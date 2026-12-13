import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { warmCartCorsCustomDomains } from '@/lib/cart/warm-cart-cors-custom-domains';
import {
  ANALYTICS_CONVERSION_API_PATH,
  isAliasApiShapedOnRewritableHost,
  isLegacyAnalyticsConversionPath,
  isLegacyKlumpWooCommerceWebhookPath,
  KLUMP_WEBHOOK_API_PATH,
  matchAliasApiPrefixShape,
} from '@/lib/proxy/api-alias';
import {
  EDGE_CART_CORS_API_PATHS,
  isAllowedEdgeCartOriginShape,
} from '@/lib/proxy/edge-cart-origin';
import { decorateEdgeCartRateLimitResponse } from '@/lib/proxy/edge-cart-rate-limit-cors';
import {
  getSlugForOriginCustomDomain,
  isLocalhost,
  isVercelPreview,
  ROOT_DOMAIN,
} from '@/lib/proxy/host';
import { isAuthenticatedInternalRequest } from '@/lib/proxy/request-classification';
import { checkRateLimit, createRateLimitResponse } from '@/lib/rate-limit';
import { isRecentlyUnmappedCustomDomain } from '@/lib/reverse-domain-cache';
import { getCurrentSlugForAlias } from '@/lib/slug-alias-cache';

export type ApiSecurityContext = {
  isLegacyAnalyticsConversionPost: boolean;
  isLegacyKlumpWebhook: boolean;
  aliasApiShape: ReturnType<typeof matchAliasApiPrefixShape>;
  isAliasApiShaped: boolean;
  apiRateLimitPathname: string;
};

/** Computes only synchronous API-routing facts, before any alias lookup. */
export function getApiSecurityContext(
  pathname: string,
  hostname: string,
  method: string
): ApiSecurityContext {
  const isLegacyAnalyticsConversionPost =
    isLegacyAnalyticsConversionPath(pathname) && method === 'POST';
  const isLegacyKlumpWebhook = isLegacyKlumpWooCommerceWebhookPath(pathname);
  const aliasApiShape = matchAliasApiPrefixShape(pathname);
  const isAliasApiShaped = isAliasApiShapedOnRewritableHost(
    hostname,
    aliasApiShape
  );
  const apiRateLimitPathname = isLegacyKlumpWebhook
    ? KLUMP_WEBHOOK_API_PATH
    : isLegacyAnalyticsConversionPost
      ? ANALYTICS_CONVERSION_API_PATH
      : isAliasApiShaped && aliasApiShape
        ? aliasApiShape.apiPathname
        : pathname;
  return {
    isLegacyAnalyticsConversionPost,
    isLegacyKlumpWebhook,
    aliasApiShape,
    isAliasApiShaped,
    apiRateLimitPathname,
  };
}

/**
 * A confirmed current or retired merchant slug can also be a storefront
 * route name, excluded from speculative alias matching. In that case the
 * early stage missed the canonical API path. Guard it immediately before
 * the rewrite. Never charge a path that the early stage already counted.
 */
export function guardConfirmedApiRewrite(
  request: NextRequest,
  pathname: string,
  hostname: string,
  target: string
): Promise<NextResponse | null> {
  const early = getApiSecurityContext(pathname, hostname, request.method);
  if (early.apiRateLimitPathname === target) return Promise.resolve(null);
  return runApiSecurityStage(
    request,
    getApiSecurityContext(target, hostname, request.method)
  );
}

/**
 * Preserves the alias-shaped API guard order: rate limiting happens before the
 * confirmed alias lookup, and validation applies only to the confirmed path.
 */
export async function runApiSecurityStage(
  request: NextRequest,
  context: ApiSecurityContext
): Promise<NextResponse | null> {
  const { apiRateLimitPathname, aliasApiShape, isAliasApiShaped } = context;
  // Repeat forged origins are rejected before they can burn the caller's
  // budget: only origins whose unmapped status was recently observed take
  // this path, so cold origins still flow through the limiter to the
  // async lookup (which populates the negative on a miss). The limiter
  // itself stays first for everything else.
  if (apiRateLimitPathname.startsWith('/api')) {
    const earlyRejection = checkKnownBadOrigin(request, apiRateLimitPathname);
    if (earlyRejection) return earlyRejection;
  }
  if (apiRateLimitPathname.startsWith('/api')) {
    const isExemptInternalCall =
      !isAliasApiShaped &&
      apiRateLimitPathname.startsWith('/api/internal/') &&
      isAuthenticatedInternalRequest(request);
    const rateLimitPathname =
      request.method === 'OPTIONS' &&
      EDGE_CART_CORS_API_PATHS.has(apiRateLimitPathname)
        ? '/api/storefront/cart/preflight'
        : apiRateLimitPathname;
    const rateLimitResult = isExemptInternalCall
      ? null
      : await checkRateLimit(request, rateLimitPathname);
    if (rateLimitResult && !rateLimitResult.allowed) {
      const rateLimitResponse = createRateLimitResponse(
        rateLimitResult.limit,
        rateLimitResult.remaining,
        rateLimitResult.resetTime
      );
      return decorateEdgeCartRateLimitResponse(
        request,
        apiRateLimitPathname,
        rateLimitResponse
      );
    }
  }

  let apiSecurityPathname = apiRateLimitPathname;
  if (isAliasApiShaped && aliasApiShape) {
    const confirmedAliasSlug = await getCurrentSlugForAlias(
      aliasApiShape.prefix
    );
    apiSecurityPathname = confirmedAliasSlug
      ? aliasApiShape.apiPathname
      : request.nextUrl.pathname;
  }
  if (!apiSecurityPathname.startsWith('/api')) return null;

  const method = request.method;
  if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
    const contentLength = request.headers.get('content-length');
    if (contentLength && Number.parseInt(contentLength, 10) > 2 * 1024 * 1024) {
      return decorateEdgeCartRateLimitResponse(
        request,
        apiSecurityPathname,
        NextResponse.json(
          { error: 'Payload too large', maxSize: '2MB' },
          { status: 413 }
        )
      );
    }
    const contentType = request.headers.get('content-type') || '';
    if (
      contentType &&
      !contentType.includes('application/json') &&
      !contentType.includes('multipart/form-data') &&
      !contentType.includes('application/x-www-form-urlencoded')
    ) {
      return decorateEdgeCartRateLimitResponse(
        request,
        apiSecurityPathname,
        NextResponse.json(
          { error: 'Unsupported Content-Type' },
          { status: 415 }
        )
      );
    }
  }

  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return null;
  if (isOriginCheckExempt(request, apiSecurityPathname)) return null;
  const origin = request.headers.get('origin');
  if (!origin) return null;
  let originHostname: string;
  try {
    originHostname = new URL(origin).hostname.toLowerCase();
  } catch {
    return NextResponse.json(
      { error: 'Invalid Origin header' },
      { status: 403 }
    );
  }
  const normalizedRoot = ROOT_DOMAIN.toLowerCase();
  const isAllowed =
    originHostname === normalizedRoot ||
    originHostname.endsWith(`.${normalizedRoot}`) ||
    isLocalhost(originHostname) ||
    isVercelPreview(originHostname) ||
    isAllowedEdgeCartOriginShape(origin, apiSecurityPathname);
  if (isAllowed) return null;
  const customSlug = await getSlugForOriginCustomDomain(originHostname);
  if (customSlug) {
    warmCartCorsCustomDomains.setPositive(
      originHostname.replace(/^www\./, ''),
      customSlug
    );
    return null;
  }
  return NextResponse.json(
    { error: 'Cross-origin request blocked' },
    { status: 403 }
  );
}

function isOriginCheckExempt(request: NextRequest, pathname: string): boolean {
  const authHeader = request.headers.get('Authorization');
  // Device-held cart session proofs (`Bearer cp1.*`) are used by browser edge
  // storefronts as well as native apps: cross-origin browser requests carrying
  // an `Origin` header must still pass the route/origin allowlist below so
  // non-CORS cart endpoints cannot be invoked cross-origin via `Bearer cp1.*`.
  const isCartSessionProofBearer = /^\s*bearer\s+cp1\./i.test(authHeader ?? '');
  const isBearerAuth =
    Boolean(authHeader?.startsWith('Bearer ')) && !isCartSessionProofBearer;
  const isPaymentWebhook = /^\/api\/payments\/[^/]+\/webhook$/.test(pathname);
  const isWebhook = pathname.startsWith('/api/webhooks/') || isPaymentWebhook;
  const isAuthCallback = pathname.startsWith('/api/auth/');
  const isCron = pathname.startsWith('/api/cron/');
  const isPublicAnalytics = pathname === '/api/platform/events';
  return Boolean(
    isBearerAuth || isWebhook || isAuthCallback || isCron || isPublicAnalytics
  );
}

/**
 * Pre-limiter short-circuit for repeat forged origins. Mirrors the main
 * origin gate's sync prefix (method, exemptions, presence, parse, static
 * allowlist) and rejects only origins with a recently observed unmapped
 * status; everything else falls through to the limiter and the async
 * custom-domain lookup, preserving the limiter-first guard order.
 */
function checkKnownBadOrigin(
  request: NextRequest,
  pathname: string
): NextResponse | null {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) return null;
  if (isOriginCheckExempt(request, pathname)) return null;
  const origin = request.headers.get('origin');
  if (!origin) return null;
  let originHostname: string;
  try {
    originHostname = new URL(origin).hostname.toLowerCase();
  } catch {
    return null;
  }
  const normalizedRoot = ROOT_DOMAIN.toLowerCase();
  const isAllowed =
    originHostname === normalizedRoot ||
    originHostname.endsWith(`.${normalizedRoot}`) ||
    isLocalhost(originHostname) ||
    isVercelPreview(originHostname) ||
    isAllowedEdgeCartOriginShape(origin, pathname);
  if (isAllowed) return null;
  return isRecentlyUnmappedCustomDomain(originHostname)
    ? NextResponse.json(
        { error: 'Cross-origin request blocked' },
        { status: 403 }
      )
    : null;
}
