import { NextResponse } from 'next/server';
import {
  EDGE_PREVIEW_DOMAIN,
  EDGE_STOREFRONT_DOMAIN,
} from '@/lib/proxy/edge-cart-origin';
import {
  extractSubdomain,
  isValidCustomDomain,
  RESERVED_SUBDOMAINS,
  ROOT_DOMAIN,
} from '@/lib/proxy/host';
import { requestUsesSharedPlatformHost } from './body-proof-host';
import { hasRequiredCartEnrollment } from './cart-feature-enrollment';
import {
  classifyCartRequestOrigin,
  extractPreviewMerchantUuid,
  isCartCorsOriginBoundToMerchant,
} from './edge-cart-cors-origin';
import { resolvePublished } from './merchant-resolution';
import type {
  CartRouteMerchant,
  MerchantRpcClient,
  ResolveCartMerchantDeps,
} from './merchant-resolution-types';
import { CART_PRIVATE_CACHE_CONTROL, cartErrorResponse } from './response';

export const CART_CORS_ALLOWED_HEADERS = [
  'authorization',
  'content-type',
  'x-baci-client-credential',
  'x-handoff-token',
] as const;

export const CART_CORS_ALLOW_HEADERS_VALUE =
  'Authorization, Content-Type, X-Baci-Client-Credential, X-Handoff-Token';

const PREFLIGHT_VARY_HEADER =
  'Origin, Access-Control-Request-Method, Access-Control-Request-Headers';

export interface CartCorsPreflightDeps {
  environment?: string;
  loadMerchantFeatures: NonNullable<
    ResolveCartMerchantDeps['loadMerchantFeatures']
  >;
  resolveAlias: (slug: string) => Promise<string | null>;
  rpcClient: MerchantRpcClient;
}

function appendVaryOrigin(headers: Headers): void {
  const existing = headers.get('Vary');
  if (!existing) {
    headers.set('Vary', 'Origin');
    return;
  }
  const parts = existing.split(',').map((part) => part.trim().toLowerCase());
  if (!parts.includes('origin')) {
    headers.set('Vary', `${existing}, Origin`);
  }
}

function areRequestedHeadersAllowed(headerValue: string | null): boolean {
  if (!headerValue?.trim()) return true;
  const allowed = new Set<string>(CART_CORS_ALLOWED_HEADERS);
  for (const raw of headerValue.split(',')) {
    const normalized = raw.trim().toLowerCase();
    if (normalized && !allowed.has(normalized)) {
      return false;
    }
  }
  return true;
}

async function isPreflightOriginEnrolled(
  originInfo: Extract<
    ReturnType<typeof classifyCartRequestOrigin>,
    { kind: 'cross-origin' }
  >,
  deps: CartCorsPreflightDeps
): Promise<boolean> {
  const env = deps.environment ?? process.env.NODE_ENV;
  if (
    env !== 'production' &&
    (originInfo.hostname === 'localhost' ||
      originInfo.hostname === '127.0.0.1' ||
      originInfo.hostname.endsWith('.localhost'))
  ) {
    return true;
  }
  if (originInfo.protocol !== 'https:' || originInfo.port !== '') {
    return false;
  }

  if (
    originInfo.hostname === EDGE_STOREFRONT_DOMAIN ||
    originInfo.hostname.endsWith(`.${EDGE_STOREFRONT_DOMAIN}`)
  ) {
    const storeSub = extractSubdomain(
      originInfo.hostname,
      EDGE_STOREFRONT_DOMAIN
    );
    if (!storeSub || RESERVED_SUBDOMAINS.has(storeSub)) return false;
    let resolved = await resolvePublished(deps.rpcClient, storeSub, false);
    if (!resolved.ok) {
      const aliasTarget = await deps.resolveAlias(storeSub);
      if (aliasTarget && aliasTarget !== storeSub) {
        resolved = await resolvePublished(deps.rpcClient, aliasTarget, false);
      }
    }
    if (!resolved.ok) return false;
    const features = await deps.loadMerchantFeatures(resolved.merchant.id);
    return hasRequiredCartEnrollment(features, 'anonymous');
  }

  if (
    originInfo.hostname === EDGE_PREVIEW_DOMAIN ||
    originInfo.hostname.endsWith(`.${EDGE_PREVIEW_DOMAIN}`)
  ) {
    const previewSub = extractSubdomain(
      originInfo.hostname,
      EDGE_PREVIEW_DOMAIN
    );
    if (!previewSub || RESERVED_SUBDOMAINS.has(previewSub)) return false;
    const previewUuid = extractPreviewMerchantUuid(previewSub);
    if (previewUuid) {
      const features = await deps.loadMerchantFeatures(previewUuid);
      return hasRequiredCartEnrollment(features, 'anonymous');
    }
    if (previewSub.startsWith('p-')) return false;
    const resolved = await resolvePublished(deps.rpcClient, previewSub, true);
    if (!resolved.ok || resolved.merchant.slug.toLowerCase() !== previewSub) {
      return false;
    }
    const features = await deps.loadMerchantFeatures(resolved.merchant.id);
    return hasRequiredCartEnrollment(features, 'anonymous');
  }

  const normalizedRoot = ROOT_DOMAIN.toLowerCase();
  if (
    originInfo.hostname === normalizedRoot ||
    originInfo.hostname.endsWith(`.${normalizedRoot}`) ||
    originInfo.hostname === 'usebaci.com' ||
    originInfo.hostname.endsWith('.usebaci.com')
  ) {
    return false;
  }

  if (isValidCustomDomain(originInfo.hostname)) {
    const bare = originInfo.hostname.startsWith('www.')
      ? originInfo.hostname.slice('www.'.length)
      : originInfo.hostname;
    const resolved = await resolvePublished(deps.rpcClient, bare, false);
    if (!resolved.ok) return false;
    const merchantCustom = resolved.merchant.customDomain
      ?.trim()
      .toLowerCase()
      .replace(/^www\./, '');
    if (!merchantCustom || merchantCustom !== bare) return false;
    const features = await deps.loadMerchantFeatures(resolved.merchant.id);
    return hasRequiredCartEnrollment(features, 'anonymous');
  }

  return false;
}

export async function handleCartCorsPreflight(
  request: Request,
  allowedMethods: readonly ('GET' | 'POST')[],
  deps: CartCorsPreflightDeps
): Promise<NextResponse> {
  const originInfo = classifyCartRequestOrigin(request);
  const requestedMethod = request.headers
    .get('access-control-request-method')
    ?.trim()
    .toUpperCase();
  const requestedHeaders = request.headers.get(
    'access-control-request-headers'
  );

  if (
    !requestUsesSharedPlatformHost(request, undefined, deps.environment) ||
    originInfo.kind !== 'cross-origin' ||
    !requestedMethod ||
    !allowedMethods.includes(requestedMethod as 'GET' | 'POST') ||
    !areRequestedHeadersAllowed(requestedHeaders)
  ) {
    const denied = cartErrorResponse('forbidden');
    denied.headers.set('Vary', PREFLIGHT_VARY_HEADER);
    return denied;
  }

  try {
    const enrolled = await isPreflightOriginEnrolled(originInfo, deps);
    if (!enrolled) {
      const denied = cartErrorResponse('forbidden');
      denied.headers.set('Vary', PREFLIGHT_VARY_HEADER);
      return denied;
    }
  } catch {
    const unavailable = cartErrorResponse('temporarily_unavailable');
    unavailable.headers.set('Vary', PREFLIGHT_VARY_HEADER);
    return unavailable;
  }

  return new NextResponse(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Headers': CART_CORS_ALLOW_HEADERS_VALUE,
      'Access-Control-Allow-Methods': [...allowedMethods, 'OPTIONS'].join(', '),
      'Access-Control-Max-Age': '600',
      'Access-Control-Allow-Origin': originInfo.origin,
      'Cache-Control': CART_PRIVATE_CACHE_CONTROL,
      Vary: PREFLIGHT_VARY_HEADER,
    },
  });
}

export function resolveVerifiedCartCorsOrigin(
  request: Request,
  merchant: CartRouteMerchant,
  options?: { environment?: string; matchedAliasSlug?: string | null }
): { allowed: true; crossOrigin: string | null } | { allowed: false } {
  const originInfo = classifyCartRequestOrigin(request);
  if (originInfo.kind === 'none' || originInfo.kind === 'same-origin') {
    return { allowed: true, crossOrigin: null };
  }
  if (originInfo.kind === 'invalid') {
    return { allowed: false };
  }
  if (
    !requestUsesSharedPlatformHost(request, undefined, options?.environment)
  ) {
    return { allowed: false };
  }
  if (
    !isCartCorsOriginBoundToMerchant(originInfo, merchant, {
      ...options,
      matchedAliasSlug: options?.matchedAliasSlug ?? merchant.matchedAliasSlug,
    })
  ) {
    return { allowed: false };
  }
  return { allowed: true, crossOrigin: originInfo.origin };
}

export function finalizeCartCorsResponse<T extends Response>(
  response: T,
  verifiedCrossOrigin: string | null
): T {
  appendVaryOrigin(response.headers);
  if (verifiedCrossOrigin) {
    response.headers.set('Access-Control-Allow-Origin', verifiedCrossOrigin);
    response.headers.delete('set-cookie');
  }
  return response;
}
