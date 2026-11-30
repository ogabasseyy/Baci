import type { NextRequest, NextResponse } from 'next/server';
import {
  EDGE_CART_CORS_API_PATHS,
  isAllowedEdgeCartOriginShape,
} from './edge-cart-origin';
import { isLocalhost, ROOT_DOMAIN } from './host';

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
