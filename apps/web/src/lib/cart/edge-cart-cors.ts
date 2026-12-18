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
import { isSlugShapedIdentifier } from '@/lib/validation';
import { cartPreflightMerchantHintSchema } from '@/schemas/cart-preflight-merchant-hint';
import { requestUsesSharedPlatformHost } from './body-proof-host';
import { hasRequiredCartEnrollment } from './cart-feature-enrollment';
import { classifyCartRequestOrigin } from './edge-cart-cors-origin';
import { extractPreviewMerchantUuid } from './extract-preview-merchant-uuid';
import {
  MERCHANT_HINT_QUERY_PARAMS,
  resolvePublished,
} from './merchant-resolution';
import type {
  CartRouteMerchant,
  MerchantRpcClient,
  ResolveCartMerchantDeps,
} from './merchant-resolution-types';
import { recordVerifiedCartCorsCustomDomain } from './record-verified-cart-cors-custom-domain';
import { CART_PRIVATE_CACHE_CONTROL, cartErrorResponse } from './response';

const PREFLIGHT_UUID_HINT_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const CART_CORS_ALLOW_HEADERS_VALUE =
  'Authorization, Content-Type, X-Baci-Cart-Probe, X-Baci-Client-Credential, X-Handoff-Token';

export const CART_CORS_ALLOWED_HEADERS = CART_CORS_ALLOW_HEADERS_VALUE.split(
  ', '
).map((h) => h.toLowerCase());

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

type PreflightEnrollmentResult =
  | { enrolled: true; merchant: CartRouteMerchant | null; previewUuid?: string }
  | { enrolled: false };

async function enrollCandidateMerchant(
  merchant: CartRouteMerchant,
  deps: CartCorsPreflightDeps,
  previewUuid?: string
): Promise<PreflightEnrollmentResult> {
  const features = await deps.loadMerchantFeatures(merchant.id);
  return hasRequiredCartEnrollment(features, 'anonymous')
    ? { enrolled: true, merchant, previewUuid }
    : { enrolled: false };
}

async function resolveEnrolledPreflightMerchant(
  originInfo: Extract<
    ReturnType<typeof classifyCartRequestOrigin>,
    { kind: 'cross-origin' }
  >,
  deps: CartCorsPreflightDeps
): Promise<PreflightEnrollmentResult> {
  const env = deps.environment ?? process.env.NODE_ENV;
  if (
    env !== 'production' &&
    (originInfo.hostname === 'localhost' ||
      originInfo.hostname === '127.0.0.1' ||
      originInfo.hostname.endsWith('.localhost'))
  ) {
    return { enrolled: true, merchant: null };
  }
  if (originInfo.protocol !== 'https:' || originInfo.port !== '') {
    return { enrolled: false };
  }

  if (
    originInfo.hostname === EDGE_STOREFRONT_DOMAIN ||
    originInfo.hostname.endsWith(`.${EDGE_STOREFRONT_DOMAIN}`)
  ) {
    const sub = extractSubdomain(originInfo.hostname, EDGE_STOREFRONT_DOMAIN);
    if (!sub || RESERVED_SUBDOMAINS.has(sub)) return { enrolled: false };
    let resolved = await resolvePublished(deps.rpcClient, sub, false);
    let matchedAliasSlug: string | undefined;
    if (!resolved.ok) {
      const aliasTarget = await deps.resolveAlias(sub);
      if (aliasTarget && aliasTarget !== sub) {
        resolved = await resolvePublished(deps.rpcClient, aliasTarget, false);
        matchedAliasSlug = sub;
      }
    }
    if (!resolved.ok) return { enrolled: false };
    return enrollCandidateMerchant(
      matchedAliasSlug
        ? { ...resolved.merchant, matchedAliasSlug }
        : resolved.merchant,
      deps
    );
  }

  if (
    originInfo.hostname === EDGE_PREVIEW_DOMAIN ||
    originInfo.hostname.endsWith(`.${EDGE_PREVIEW_DOMAIN}`)
  ) {
    const sub = extractSubdomain(originInfo.hostname, EDGE_PREVIEW_DOMAIN);
    if (!sub || RESERVED_SUBDOMAINS.has(sub)) return { enrolled: false };
    const previewUuid = extractPreviewMerchantUuid(sub);
    if (previewUuid) {
      const resolved = await resolvePublished(
        deps.rpcClient,
        previewUuid,
        false,
        'resolve_storefront_cart_preview_merchant'
      );
      return resolved.ok && resolved.merchant.id.toLowerCase() === previewUuid
        ? enrollCandidateMerchant(resolved.merchant, deps, previewUuid)
        : { enrolled: false };
    }
    if (sub.startsWith('p-')) return { enrolled: false };
    const resolved = await resolvePublished(deps.rpcClient, sub, false);
    return resolved.ok && resolved.merchant.slug.toLowerCase() === sub
      ? enrollCandidateMerchant(resolved.merchant, deps)
      : { enrolled: false };
  }

  const normalizedRoot = ROOT_DOMAIN.toLowerCase();
  if (
    originInfo.hostname === normalizedRoot ||
    originInfo.hostname.endsWith(`.${normalizedRoot}`) ||
    originInfo.hostname === 'usebaci.com' ||
    originInfo.hostname.endsWith('.usebaci.com')
  ) {
    return { enrolled: false };
  }

  if (isValidCustomDomain(originInfo.hostname)) {
    const bare = originInfo.hostname.replace(/^www\./, '');
    const resolved = await resolvePublished(deps.rpcClient, bare, false);
    const merchantCustom = resolved.ok
      ? resolved.merchant.customDomain
          ?.trim()
          .toLowerCase()
          .replace(/^www\./, '')
      : null;
    if (resolved.ok && merchantCustom === bare) {
      const enrollment = await enrollCandidateMerchant(resolved.merchant, deps);
      if (enrollment.enrolled) {
        recordVerifiedCartCorsCustomDomain(
          bare,
          resolved.merchant.slug.toLowerCase()
        );
      }
      return enrollment;
    }
    return { enrolled: false };
  }

  return { enrolled: false };
}

function parsePreflightUrlHint(
  request: Request
): { hint: string | null; ok: true } | { ok: false } {
  const url = new URL(request.url);
  let resolvedHint: string | null = null;
  for (const param of MERCHANT_HINT_QUERY_PARAMS) {
    const raw = url.searchParams.get(param);
    if (raw === null || !raw.trim()) continue;
    const parsed = cartPreflightMerchantHintSchema.safeParse(raw);
    if (!parsed.success) return { ok: false };
    if (resolvedHint === null) {
      resolvedHint = parsed.data;
    } else if (resolvedHint !== parsed.data) {
      return { ok: false };
    }
  }
  return { hint: resolvedHint, ok: true };
}

async function doesUrlHintMatchPreflightMerchant(
  urlHint: string | null,
  preflight: Extract<PreflightEnrollmentResult, { enrolled: true }>,
  resolveAlias: CartCorsPreflightDeps['resolveAlias']
): Promise<boolean> {
  if (!urlHint || !preflight.merchant) return true;
  const slug = preflight.merchant.slug.toLowerCase();
  const custom = preflight.merchant.customDomain
    ?.trim()
    .toLowerCase()
    .replace(/^www\./, '');
  if (
    urlHint === slug ||
    urlHint === preflight.previewUuid ||
    urlHint === preflight.merchant.matchedAliasSlug?.toLowerCase() ||
    (custom && urlHint.replace(/^www\./, '') === custom)
  ) {
    return true;
  }
  if (
    !isSlugShapedIdentifier(urlHint) ||
    urlHint.length > 63 ||
    PREFLIGHT_UUID_HINT_REGEX.test(urlHint)
  ) {
    return false;
  }
  return (await resolveAlias(urlHint))?.toLowerCase() === slug;
}

function preflightError(
  code: 'forbidden' | 'temporarily_unavailable'
): NextResponse {
  const response = cartErrorResponse(code);
  response.headers.set('Vary', PREFLIGHT_VARY_HEADER);
  return response;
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
  const parsedHint = parsePreflightUrlHint(request);
  if (
    !parsedHint.ok ||
    !requestUsesSharedPlatformHost(request, undefined, deps.environment) ||
    originInfo.kind !== 'cross-origin' ||
    !requestedMethod ||
    !allowedMethods.includes(requestedMethod as 'GET' | 'POST') ||
    !areRequestedHeadersAllowed(
      request.headers.get('access-control-request-headers')
    )
  ) {
    return preflightError('forbidden');
  }

  try {
    const preflight = await resolveEnrolledPreflightMerchant(originInfo, deps);
    if (
      !preflight.enrolled ||
      !(await doesUrlHintMatchPreflightMerchant(
        parsedHint.hint,
        preflight,
        deps.resolveAlias
      ))
    ) {
      return preflightError('forbidden');
    }
  } catch {
    return preflightError('temporarily_unavailable');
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
