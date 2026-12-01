import type { NextRequest, NextResponse } from 'next/server';
import {
  EDGE_CART_CORS_API_PATHS,
  isAllowedEdgeCartOriginShape,
} from './edge-cart-origin';
import { isLocalhost, ROOT_DOMAIN } from './host';
import { isWarmMappedCustomDomain } from './is-warm-mapped-custom-domain';

/**
 * Attaches cookieless CORS + Vary headers to middleware early-rejection
 * responses (429 rate-limit, 413 payload-too-large, 415 unsupported media type)
 * on edge-cart routes when the caller presents an admitted edge origin or an
 * already-warm custom-domain mapping in memory. Never performs uncached Edge
 * Config or database lookups on the rejected path.
 */
export function decorateEdgeCartRateLimitResponse(
  request: NextRequest,
  pathname: string,
  response: NextResponse,
  options?: {
    isWarmCustomDomain?: (hostname: string) => boolean;
  }
): NextResponse {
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
  const checkWarmCustomDomain =
    options?.isWarmCustomDomain ?? isWarmMappedCustomDomain;
  const allowed =
    isAllowedEdgeCartOriginShape(parsed.origin, pathname) ||
    (isHttpsDefaultPort &&
      (hostname === normalizedRoot ||
        hostname.endsWith(`.${normalizedRoot}`) ||
        checkWarmCustomDomain(hostname))) ||
    (process.env.NODE_ENV !== 'production' && isLocalhost(hostname));

  if (allowed) {
    response.headers.set('Access-Control-Allow-Origin', parsed.origin);
    response.headers.set(
      'Access-Control-Expose-Headers',
      'Retry-After, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset'
    );
  }
  return response;
}
