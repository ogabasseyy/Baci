import type { NextRequest, NextResponse } from 'next/server';
import { IMEI_DOCUMENT_CACHE_POLICY } from '@/config/imei-document-cache-policy';
import { OGABASSEY_COMPARE_CACHE_PATHS } from '@/config/ogabassey-compare-cache-paths';
import { OGABASSEY_UTILITY_DOCUMENT_CACHE_POLICY } from '@/config/ogabassey-utility-document-cache-policy';
import {
  buildStorefrontDocumentCacheHeaders,
  type StorefrontDocumentCacheKind,
} from '@/config/storefront-cdn-cache-control';
import { selectStorefrontDocumentCacheKind } from '@/config/storefront-document-cache-kind';
import { isStorefrontMetadataBlockingBotUserAgent } from '@/config/storefront-metadata-cache-bots';
import { normalizeHostname } from '@/lib/proxy/host';
import {
  canUseLongDownstreamStorefrontCache,
  isCacheablePublicStorefrontDocument,
  isCacheablePublicStorefrontDocumentRequest,
  isStorefrontPdpDocument,
  shouldSetStorefrontDocumentCacheControl,
} from '@/lib/proxy/public-cache-eligibility';
import {
  getStorefrontPublicationResponseCacheTag,
  getStorefrontPublicCachePolicy,
} from '@/lib/proxy/public-cache-policy';
import { hasStorefrontAuthSessionHint } from '@/lib/proxy/request-classification';
import { appendVaryHeader } from '@/lib/proxy/request-headers';
import {
  BOT_USER_AGENT_REGEX,
  IMAGE_FILES_REGEX,
} from '@/lib/proxy/routing-constants';
import {
  getNestedProductSubrouteSegment,
  isStorefrontNestedListingPath,
} from '@/lib/proxy/routing-policy';

/** Apply browser, Vercel CDN, and downstream Cloudflare cache headers for a storefront document. */
export function applyStorefrontDocumentCacheHeaders(
  response: NextResponse,
  kind: StorefrontDocumentCacheKind,
  publicationCacheTag: string | null
): void {
  const cacheHeaders = buildStorefrontDocumentCacheHeaders(kind);
  response.headers.set('Cache-Control', cacheHeaders.cacheControl);
  if (cacheHeaders.vercelCdnCacheControl) {
    response.headers.set(
      'Vercel-CDN-Cache-Control',
      cacheHeaders.vercelCdnCacheControl
    );
  } else {
    response.headers.delete('Vercel-CDN-Cache-Control');
  }
  if (cacheHeaders.cdnCacheControl) {
    response.headers.set('CDN-Cache-Control', cacheHeaders.cdnCacheControl);
  } else {
    response.headers.delete('CDN-Cache-Control');
  }
  if (cacheHeaders.vercelCdnCacheControl && publicationCacheTag) {
    response.headers.set('Vercel-Cache-Tag', publicationCacheTag);
  } else {
    response.headers.delete('Vercel-Cache-Tag');
  }
}

function isCacheableRestrictedStorefrontDocument(
  request: NextRequest | undefined,
  response: NextResponse,
  hasAuthSessionHint: boolean,
  routerHeaders: readonly string[]
): boolean {
  // This catches cookies set by the proxy. Vercel and the origin-respecting
  // Cloudflare rule separately decline final responses that set cookies.
  // Require a browser document even when Next strips its internal RSC headers
  // before Proxy runs. Cloudflare checks the original request headers.
  return (
    isCacheablePublicStorefrontDocumentRequest(request) &&
    request?.headers.get('sec-fetch-dest') === 'document' &&
    !hasAuthSessionHint &&
    !request?.cookies.has('__prerender_bypass') &&
    !request?.cookies.has('__next_preview_data') &&
    !response.headers.has('set-cookie') &&
    !routerHeaders.some((header) => request?.headers.has(header)) &&
    !request?.headers.get('accept')?.includes('text/x-component')
  );
}

/** Apply route- and bot-aware cache directives for storefront, feed, asset, and dashboard responses. */
export function applyResponseCacheHeaders({
  response,
  pathname,
  userAgent,
  routeType,
  request,
  hostname,
}: {
  response: NextResponse;
  pathname: string;
  userAgent: string;
  routeType: 'admin' | 'auth' | 'storefront' | 'api';
  request?: NextRequest;
  hostname?: string;
}): NextResponse {
  const effectiveUserAgent =
    userAgent || request?.headers.get('user-agent') || '';
  const isBot = BOT_USER_AGENT_REGEX.test(effectiveUserAgent);
  const isMetadataBlockingBot =
    isStorefrontMetadataBlockingBotUserAgent(effectiveUserAgent);

  // Add cache headers for static assets
  if (
    (pathname.startsWith('/_next/static') ||
      pathname.startsWith('/images') ||
      pathname.match(IMAGE_FILES_REGEX)) &&
    pathname !== '/favicon.ico'
  ) {
    response.headers.set(
      'Cache-Control',
      'public, max-age=31536000, immutable'
    );
    return response;
  }

  // Cache product feed APIs - longer for bots
  if (
    pathname.startsWith('/api/feed/google-merchant') ||
    pathname.startsWith('/api/feed/facebook') ||
    pathname.startsWith('/api/feed/tiktok')
  ) {
    response.headers.set(
      'Cache-Control',
      isBot
        ? 's-maxage=7200, stale-while-revalidate=172800'
        : 's-maxage=3600, stale-while-revalidate=86400'
    );
    return response;
  }

  // Let the public storefront autocomplete route own its own cache headers
  // (layered CDN headers on 200; uncached on errors/timeouts/saturated fallbacks).
  if (pathname === '/api/search/autocomplete') {
    return response;
  }

  if (
    routeType === 'storefront' &&
    hostname &&
    normalizeHostname(hostname) === IMEI_DOCUMENT_CACHE_POLICY.hostname &&
    IMEI_DOCUMENT_CACHE_POLICY.paths.has(pathname)
  ) {
    const hasAuthSessionHint = hasStorefrontAuthSessionHint(request);
    const cacheable = isCacheableRestrictedStorefrontDocument(
      request,
      response,
      hasAuthSessionHint,
      IMEI_DOCUMENT_CACHE_POLICY.routerHeaders
    );
    let cacheKind: StorefrontDocumentCacheKind = 'non-cacheable';
    if (cacheable) {
      cacheKind = isMetadataBlockingBot
        ? 'metadata-blocking-bot'
        : 'cacheable-imei-document';
    }
    applyStorefrontDocumentCacheHeaders(response, cacheKind, null);
    if (hasAuthSessionHint) {
      appendVaryHeader(response, 'Cookie');
    }
    return response;
  }

  if (
    routeType === 'storefront' &&
    hostname &&
    normalizeHostname(hostname) ===
      OGABASSEY_UTILITY_DOCUMENT_CACHE_POLICY.hostname &&
    OGABASSEY_UTILITY_DOCUMENT_CACHE_POLICY.paths.has(pathname)
  ) {
    const hasAuthSessionHint = hasStorefrontAuthSessionHint(request);
    const cacheable = isCacheableRestrictedStorefrontDocument(
      request,
      response,
      hasAuthSessionHint,
      OGABASSEY_UTILITY_DOCUMENT_CACHE_POLICY.routerHeaders
    );
    let cacheKind: StorefrontDocumentCacheKind = 'non-cacheable';
    if (cacheable) {
      cacheKind = isMetadataBlockingBot
        ? 'metadata-blocking-bot'
        : 'cacheable-utility-document';
    }
    applyStorefrontDocumentCacheHeaders(response, cacheKind, null);
    if (hasAuthSessionHint) {
      appendVaryHeader(response, 'Cookie');
    }
    return response;
  }

  // Keep SEO listing subroutes cacheable; they share the 3-segment shape used
  // by category PDPs but do not stream PDP metadata/content slots.
  if (isStorefrontNestedListingPath(pathname, hostname, routeType)) {
    const hasCacheableDocumentRequest =
      isCacheablePublicStorefrontDocumentRequest(request);
    const hasAuthSessionHint = hasStorefrontAuthSessionHint(request);

    const isComparison =
      getNestedProductSubrouteSegment(pathname, hostname, routeType) ===
      'compare';
    const privateComparison =
      isComparison &&
      (request?.cookies.has('__prerender_bypass') ||
        request?.cookies.has('__next_preview_data') ||
        response.headers.has('set-cookie') ||
        IMEI_DOCUMENT_CACHE_POLICY.routerHeaders.some((header) =>
          request?.headers.has(header)
        ) ||
        request?.headers.get('accept')?.includes('text/x-component'));

    if (
      !hasCacheableDocumentRequest ||
      hasAuthSessionHint ||
      privateComparison
    ) {
      applyStorefrontDocumentCacheHeaders(response, 'non-cacheable', null);
      if (hasAuthSessionHint) {
        appendVaryHeader(response, 'Cookie');
      }
      return response;
    }

    if (isMetadataBlockingBot) {
      applyStorefrontDocumentCacheHeaders(
        response,
        'metadata-blocking-bot',
        null
      );
      return response;
    }

    // PPR also returns 200 for absent pairs. A URL shape is insufficient
    // evidence for long cache lifetimes. Keep all unlisted pairs short.
    if (
      isComparison &&
      hostname &&
      normalizeHostname(hostname) === 'ogabassey.com' &&
      OGABASSEY_COMPARE_CACHE_PATHS.has(pathname)
    ) {
      applyStorefrontDocumentCacheHeaders(
        response,
        'cacheable',
        getStorefrontPublicationResponseCacheTag(pathname, hostname)
      );
      return response;
    }

    response.headers.set(
      'Cache-Control',
      isBot && !isComparison
        ? 's-maxage=1800, stale-while-revalidate=7200'
        : 's-maxage=300, stale-while-revalidate=86400'
    );
    const publicationCacheTag = getStorefrontPublicationResponseCacheTag(
      pathname,
      hostname
    );
    if (publicationCacheTag) {
      response.headers.set('Vercel-Cache-Tag', publicationCacheTag);
    } else {
      response.headers.delete('Vercel-Cache-Tag');
    }
    return response;
  }

  // Storefront HTML documents. Public anonymous documents get a short CDN TTL:
  // home, catalog/category listings, canonical PDPs, public blog pages, and
  // static trust/content pages. Per-user route groups like account, checkout,
  // cart, wallet, receipts, and order-success MUST stay no-store so the edge
  // never caches private or non-canonical content.
  if (shouldSetStorefrontDocumentCacheControl(pathname, hostname, routeType)) {
    const hasCacheableDocumentRequest =
      isCacheablePublicStorefrontDocumentRequest(request);
    const hasAuthSessionHint = hasStorefrontAuthSessionHint(request);
    const cacheable =
      hasCacheableDocumentRequest &&
      !hasAuthSessionHint &&
      isCacheablePublicStorefrontDocument(pathname, hostname, routeType, false);
    const cachePolicy = getStorefrontPublicCachePolicy(pathname, hostname);
    const cacheKind = selectStorefrontDocumentCacheKind({
      cacheable: !hasAuthSessionHint && cacheable,
      isMetadataBlockingBot,
      hasPurgePolicy: Boolean(cachePolicy),
      isPdp: isStorefrontPdpDocument(pathname, hostname, routeType),
      durablePdpPurge: cachePolicy?.durablePdpPurge === true,
      canUseLongCache: canUseLongDownstreamStorefrontCache(
        pathname,
        hostname,
        routeType
      ),
    });
    applyStorefrontDocumentCacheHeaders(
      response,
      cacheKind,
      getStorefrontPublicationResponseCacheTag(pathname, hostname)
    );
    if (hasAuthSessionHint) {
      appendVaryHeader(response, 'Cookie');
    }
    return response;
  }

  // No cache for authenticated routes
  if (pathname.startsWith('/dashboard') || pathname.startsWith('/api')) {
    response.headers.set(
      'Cache-Control',
      'no-cache, must-revalidate, max-age=0'
    );
    return response;
  }

  return response;
}
