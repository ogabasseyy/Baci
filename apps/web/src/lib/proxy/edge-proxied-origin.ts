import type { NextRequest } from 'next/server';
import { EDGE_STOREFRONT_DOMAIN } from './edge-cart-origin';
import { hasVerifiedEdgeProxyToken } from './edge-proxy-auth';
import { extractSubdomain, RESERVED_SUBDOMAINS, ROOT_DOMAIN } from './host';

export const EDGE_PROXIED_ROW6_API_PATHS: ReadonlySet<string> = new Set([
  '/api/csrf',
  '/api/forms/submit',
  '/api/newsletter/subscribe',
  '/api/platform/events',
  '/api/events',
  '/api/storefront/cart',
  '/api/storefront/cart/account',
  '/api/storefront/cart/bootstrap',
  '/api/storefront/cart/checkout',
  '/api/storefront/cart/checkout/reconcile',
  '/api/storefront/cart/commands',
  '/api/storefront/cart/continuity',
  '/api/storefront/cart/handoff',
  '/api/storefront/cart/handoff/redeem',
  '/api/storefront/cart/legacy',
  '/api/storefront/cart/realtime',
  '/api/storefront/cart/session/revoke',
  '/api/storefront/product-requests',
  '/api/storefront/social-proof',
]);

/**
 * Admits verified `baci-storefront-dispatch` Row 6 API proxies originating from
 * `https://<slug>.<isolatedStoreDomain>` when targeting `<same-slug>.<rootDomain>`.
 * Unauthenticated requests or cross-tenant slug mismatches fail closed.
 */
export function isAllowedVerifiedEdgeProxiedOrigin(
  request: NextRequest,
  origin: string,
  pathname: string
): boolean {
  if (
    !EDGE_PROXIED_ROW6_API_PATHS.has(pathname) ||
    !hasVerifiedEdgeProxyToken(request)
  ) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' || parsed.port !== '') {
    return false;
  }
  const isolatedDomain = (
    process.env.NEXT_PUBLIC_ISOLATED_STORE_DOMAIN || EDGE_STOREFRONT_DOMAIN
  )
    .trim()
    .toLowerCase();
  const originSubdomain = extractSubdomain(parsed.hostname, isolatedDomain);
  if (!originSubdomain || RESERVED_SUBDOMAINS.has(originSubdomain)) {
    return false;
  }
  const targetHost = request.headers.get('host') || request.nextUrl.hostname;
  const targetSubdomain = extractSubdomain(targetHost, ROOT_DOMAIN);
  return originSubdomain === targetSubdomain;
}
