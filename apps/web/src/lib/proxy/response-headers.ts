import type { NextRequest, NextResponse } from 'next/server';
import { STOREFRONT_METADATA_CACHE_BUCKET_HEADER } from '@/config/storefront-metadata-cache-bots';
import { readOxygenHostedOrigins } from '@/lib/payments/oxygen/oxygen-hosted-origins';
import { applyBlogQueryNoindexHeader } from '@/lib/proxy/blog-query-noindex-header';
import { generateCSP } from '@/lib/proxy/csp';
import { isLocalhost } from '@/lib/proxy/host';
import {
  isOxygenPaymentSurface,
  isStorefrontCheckoutPath,
} from '@/lib/proxy/oxygen-payment-surface';
import { appendVaryHeader } from '@/lib/proxy/request-headers';
import {
  applyResponseCacheHeaders,
  applyStorefrontDocumentCacheHeaders,
} from '@/lib/proxy/storefront-cache-headers';

export { applyStorefrontDocumentCacheHeaders };

export function applySecurityHeaders(
  response: NextResponse,
  pathname: string,
  userAgent: string,
  routeType: 'admin' | 'auth' | 'storefront' | 'api',
  isLocal: boolean,
  nonce?: string,
  request?: NextRequest,
  hostname?: string,
  oxygenOwned = false,
  preserveCacheHeaders = false
): NextResponse {
  // Apply Content Security Policy
  const csp = generateCSP(
    routeType,
    isLocal,
    nonce,
    pathname,
    request?.nextUrl.searchParams,
    oxygenOwned,
    routeType === 'storefront' ? hostname : undefined
  );
  response.headers.set('Content-Security-Policy', csp);

  // Add missing security headers
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('X-Frame-Options', 'SAMEORIGIN');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  // Storefront checkout embeds the Credit Direct BNPL flow in an in-page iframe
  // (see CSP frame-src) that runs camera-based identity verification. A blanket
  // `camera=()` allowlist disables the camera for the page AND every nested
  // iframe, so getUserMedia is hard-blocked before the browser can prompt.
  //
  // Per the Permissions Policy spec, a cross-origin iframe only gets a feature
  // if the embedding document has it enabled for its OWN origin — i.e. `self`
  // MUST be in the allowlist, otherwise delegation to the listed origins fails.
  // So we grant `self` plus the Credit Direct verification origins (live + the
  // cdl.test.lendastack.io test host used when isLive=false, matching the CSP
  // frame-src allowlist).
  //
  // To avoid handing camera/mic to every storefront page (getRouteType() buckets
  // all marketing/product/category pages as "storefront"), this is scoped to
  // checkout paths and the Oxygen payment surface. Everywhere else stays disabled.
  const isCheckoutRoute =
    routeType === 'storefront' && isStorefrontCheckoutPath(pathname);
  const launcherPath = pathname.endsWith('/')
    ? pathname.slice(0, -1)
    : pathname;
  const isBnplLauncher =
    launcherPath.endsWith('/bnpl') &&
    isStorefrontCheckoutPath(launcherPath.slice(0, -5));
  const isCreditDirectRoute =
    isCheckoutRoute || (routeType === 'storefront' && isBnplLauncher);
  const isAssuranceSdkRoute =
    routeType === 'storefront' &&
    /^\/(?:insurance(?:\/|$)|(?:[^/]+\/)?account\/assurance(?:\/|$))/.test(
      pathname
    );
  const isOxygenRoute =
    oxygenOwned &&
    routeType === 'storefront' &&
    isOxygenPaymentSurface(pathname, request?.nextUrl.searchParams);
  const selfieOrigins = isOxygenRoute
    ? readOxygenHostedOrigins()
        .selfie.map((origin) => `"${origin}" `)
        .join('')
    : '';
  const cameraAllowlist = isCreditDirectRoute
    ? `camera=(self ${selfieOrigins}"https://checkout.creditdirect.ng" "https://app.creditdirect.ng" "https://cdl.test.lendastack.io"), microphone=(self "https://checkout.creditdirect.ng" "https://app.creditdirect.ng" "https://cdl.test.lendastack.io")`
    : isAssuranceSdkRoute
      ? 'camera=(self "https://sdk.mycover.ai"), microphone=(self "https://sdk.mycover.ai")'
      : isOxygenRoute && selfieOrigins
        ? `camera=(self ${selfieOrigins.trimEnd()}), microphone=()`
        : 'camera=(), microphone=()';
  response.headers.set(
    'Permissions-Policy',
    `${cameraAllowlist}, geolocation=(), browsing-topics=()`
  );

  // Set x-nonce header for server components (admin/auth routes only)
  // 2026 pattern: Also include it in the response so it's visible in dev tools / debug
  if (nonce) {
    response.headers.set('x-nonce', nonce);
  }

  // Set pathname header for server components to detect current route
  response.headers.set('x-pathname', pathname);

  if (routeType === 'storefront') {
    // Defense in depth for direct middleware responses. Rewritten PPR HTML can
    // overwrite Vary later, so product-like rewrites also carry the internal
    // metadata bucket query param set before Next renders the route.
    appendVaryHeader(response, STOREFRONT_METADATA_CACHE_BUCKET_HEADER);
    appendVaryHeader(response, 'Accept');
    applyBlogQueryNoindexHeader(
      response,
      pathname,
      hostname,
      routeType,
      request?.nextUrl.searchParams
    );
  }

  // HSTS: Enforce HTTPS with subdomains and preload (Lighthouse Best Practice)
  // Skip on localhost to avoid Unlighthouse/CI failures (ERR_SSL_PROTOCOL_ERROR)
  if (hostname && !isLocalhost(hostname)) {
    response.headers.set(
      'Strict-Transport-Security',
      'max-age=31536000; includeSubDomains; preload'
    );
  }

  // COOP: Isolate top-level window from cross-origin documents (Lighthouse Best Practice)
  response.headers.set(
    'Cross-Origin-Opener-Policy',
    'same-origin-allow-popups'
  );

  // COEP: Cross-Origin Embedder Policy for SharedArrayBuffer support
  // Note: Google Ads/GPT don't support COEP yet, so we only apply it to admin/auth routes
  // where third-party ad embeds aren't needed. Storefront routes skip COEP to allow ads.
  // See: https://developers.google.com/publisher-tag/guides/cross-origin-embedder-policy
  if (routeType === 'admin' || routeType === 'auth') {
    response.headers.set('Cross-Origin-Embedder-Policy', 'credentialless');
  }
  // Storefront and API routes: no COEP to allow Google Ads iframes

  if (preserveCacheHeaders) {
    return response;
  }

  return applyResponseCacheHeaders({
    response,
    pathname,
    userAgent,
    routeType,
    request,
    hostname,
  });
}
