import type { NextRequest, NextResponse } from 'next/server';
import {
  extractSubdomain,
  isLocalhost,
  RESERVED_SUBDOMAINS,
  ROOT_DOMAIN,
} from './host';

export const EDGE_STOREFRONT_DOMAIN = 'mybaci.store';
export const EDGE_PREVIEW_DOMAIN = 'baci-preview.com';

export const EDGE_CART_CORS_API_PATHS: ReadonlySet<string> = new Set([
  '/api/storefront/cart',
  '/api/storefront/cart/bootstrap',
  '/api/storefront/cart/commands',
  '/api/storefront/cart/handoff',
]);

/**
 * Synchronous structural admission for isolated edge storefront origins
 * (`https://<slug>.mybaci.store` and `https://<preview>.baci-preview.com`)
 * calling the four cookieless cross-origin cart endpoints. Tenant-level
 * binding (`Origin` vs resolved merchant) is enforced inside each cart route.
 */
export function isAllowedEdgeCartOriginShape(
  origin: string,
  pathname: string
): boolean {
  if (!EDGE_CART_CORS_API_PATHS.has(pathname)) {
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
  const hostname = parsed.hostname.replace(/\.+$/, '').toLowerCase();
  const storeSubdomain = extractSubdomain(hostname, EDGE_STOREFRONT_DOMAIN);
  if (storeSubdomain && !RESERVED_SUBDOMAINS.has(storeSubdomain)) {
    return true;
  }
  const previewSubdomain = extractSubdomain(hostname, EDGE_PREVIEW_DOMAIN);
  if (previewSubdomain && !RESERVED_SUBDOMAINS.has(previewSubdomain)) {
    return true;
  }
  return false;
}

/**
 * Attaches cookieless CORS + Vary headers to middleware 429 rate-limit
 * responses on edge-cart routes when the caller presents an admitted origin,
 * so browsers expose `status === 429` and `Retry-After` / `retryAfter` instead
 * of an opaque network error.
 */
export async function decorateEdgeCartRateLimitResponse(
  request: NextRequest,
  pathname: string,
  response: NextResponse,
  options: {
    isRecentlyUnmappedCustomDomain: (hostname: string) => boolean;
    resolveCustomDomainSlug: (hostname: string) => Promise<string | null>;
  }
): Promise<NextResponse> {
  if (!EDGE_CART_CORS_API_PATHS.has(pathname)) {
    return response;
  }
  response.headers.set('Vary', 'Origin');
  response.headers.set('Cache-Control', 'private, no-store');
  response.headers.delete('Access-Control-Allow-Credentials');

  const rawOrigin = request.headers.get('origin')?.trim();
  if (!rawOrigin) {
    return response;
  }
  let parsed: URL;
  try {
    parsed = new URL(rawOrigin);
  } catch {
    return response;
  }
  if (parsed.origin !== rawOrigin) {
    return response;
  }

  const hostname = parsed.hostname.replace(/\.+$/, '').toLowerCase();
  const normalizedRoot = ROOT_DOMAIN.toLowerCase();
  const isHttpsDefaultPort = parsed.protocol === 'https:' && parsed.port === '';
  let allowed =
    isAllowedEdgeCartOriginShape(parsed.origin, pathname) ||
    (isHttpsDefaultPort &&
      (hostname === normalizedRoot ||
        hostname.endsWith(`.${normalizedRoot}`))) ||
    (process.env.NODE_ENV !== 'production' && isLocalhost(hostname));

  if (
    !allowed &&
    isHttpsDefaultPort &&
    !options.isRecentlyUnmappedCustomDomain(hostname)
  ) {
    allowed = Boolean(await options.resolveCustomDomainSlug(hostname));
  }

  if (allowed) {
    response.headers.set('Access-Control-Allow-Origin', parsed.origin);
    response.headers.set(
      'Access-Control-Expose-Headers',
      'Retry-After, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset'
    );
  }
  return response;
}
