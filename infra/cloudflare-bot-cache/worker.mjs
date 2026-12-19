import {
  allowsPublicHtmlHeaders,
  BOT_CACHE_BUCKET_VALUE,
  BOT_HTML_EDGE_TTL_SECONDS,
  isEligibleBotHtmlCacheRequest,
  isMetadataBlockingBotUserAgent,
  STOREFRONT_METADATA_CACHE_BUCKET_QUERY_PARAM,
} from './bot-cache-policy.mjs';
import { handleComparison } from './comparison-cache.mjs';
import { handleVariant, VARIANT_CACHE_PREFIX } from './variant-cache.mjs';

const DOWNSTREAM_BOT_CACHE_CONTROL =
  'private, no-store, max-age=0, must-revalidate';

export function sanitizeRedirectLocation(locationValue, requestUrl) {
  if (!locationValue?.includes(STOREFRONT_METADATA_CACHE_BUCKET_QUERY_PARAM)) {
    return locationValue;
  }

  try {
    const base = new URL(requestUrl);
    const parsed = new URL(locationValue, base);
    parsed.searchParams.delete(STOREFRONT_METADATA_CACHE_BUCKET_QUERY_PARAM);
    if (
      !locationValue.startsWith('http://') &&
      !locationValue.startsWith('https://')
    ) {
      return `${parsed.pathname}${parsed.search}${parsed.hash}`;
    }
    return parsed.toString();
  } catch {
    return locationValue;
  }
}

export function buildBucketedBotSubrequest(request) {
  const bucketedUrl = new URL(request.url);
  bucketedUrl.searchParams.set(
    STOREFRONT_METADATA_CACHE_BUCKET_QUERY_PARAM,
    BOT_CACHE_BUCKET_VALUE
  );

  // Strip residual non-auth cookies (e.g. __cf_bm) so the shared bot cache entry
  // is guaranteed 100% cookie-free at the origin.
  const cleanHeaders = new Headers(request.headers);
  cleanHeaders.delete('cookie');

  return new Request(bucketedUrl.toString(), {
    headers: cleanHeaders,
    method: request.method,
    redirect: 'manual',
  });
}

function stripExternalBucketSpoofRequest(request) {
  const incomingUrl = new URL(request.url);
  if (
    !incomingUrl.searchParams.has(STOREFRONT_METADATA_CACHE_BUCKET_QUERY_PARAM)
  ) {
    return null;
  }

  incomingUrl.searchParams.delete(STOREFRONT_METADATA_CACHE_BUCKET_QUERY_PARAM);
  return new Request(incomingUrl.toString(), request);
}

// A warm ISR hit can replace the browser directive with Next's internal
// shared-cache lifetime. Only restore the known public utility response;
// keep the CDN policy, streamed body and all private responses intact.
function utilityDocumentResponse(response) {
  const { headers } = response;
  if (
    response.status !== 200 ||
    headers.has('set-cookie') ||
    headers.get('content-type')?.split(';')[0].trim().toLowerCase() !==
      'text/html' ||
    headers.get('cdn-cache-control') !==
      'max-age=270, stale-while-revalidate=30' ||
    headers.get('cache-control') !== 's-maxage=300, stale-while-revalidate=3300'
  )
    return response;

  const result = new Response(response.body, response);
  result.headers.set('cache-control', 'public, max-age=0, must-revalidate');
  return result;
}

export function createBotCacheHandler({ fetchImpl = fetch } = {}) {
  return async function handleRequest(request, ctx, comparisons) {
    const url = new URL(request.url);
    if (url.pathname.startsWith(VARIANT_CACHE_PREFIX)) {
      return new Response(null, { status: 404 });
    }
    // Defense-in-depth: never let an external caller spoof the internal Worker
    // cache-partition query param to read/write the bot cache bucket directly.
    const sanitizedSpoofRequest = stripExternalBucketSpoofRequest(request);
    if (sanitizedSpoofRequest) {
      return fetchImpl(sanitizedSpoofRequest, {
        cf: { cacheEverything: false, cacheTtl: -1 },
      });
    }

    if (comparisons && ctx && url.pathname.includes('/compare/')) {
      return handleComparison(request, url, ctx, comparisons, fetchImpl);
    }
    if (url.search) {
      const variant = await handleVariant(request, url, ctx, fetchImpl);
      if (variant) return variant;
    }
    if (
      (url.pathname === '/swap' || url.pathname === '/repairs') &&
      url.hostname === 'ogabassey.com' &&
      !url.search &&
      (request.method === 'GET' || request.method === 'HEAD') &&
      request.headers.get('sec-fetch-dest') === 'document' &&
      allowsPublicHtmlHeaders(request.headers) &&
      !isMetadataBlockingBotUserAgent(request.headers.get('user-agent') || '')
    ) {
      return utilityDocumentResponse(await fetchImpl(request));
    }
    if (!isEligibleBotHtmlCacheRequest(request)) {
      return fetchImpl(request);
    }

    const subrequest = buildBucketedBotSubrequest(request);
    const upstreamResponse = await fetchImpl(subrequest, {
      cf: {
        cacheEverything: true,
        cacheTtlByStatus: {
          '200-200': BOT_HTML_EDGE_TTL_SECONDS,
          '201-399': -1,
          '400-499': 0,
          '500-599': -1,
        },
      },
      redirect: 'manual',
    });

    const responseHeaders = new Headers(upstreamResponse.headers);

    if (upstreamResponse.status >= 300 && upstreamResponse.status < 400) {
      const location = responseHeaders.get('location');
      if (location) {
        responseHeaders.set(
          'location',
          sanitizeRedirectLocation(location, request.url)
        );
      }
      return new Response(
        request.method === 'HEAD' ? null : upstreamResponse.body,
        {
          headers: responseHeaders,
          status: upstreamResponse.status,
          statusText: upstreamResponse.statusText,
        }
      );
    }

    if (upstreamResponse.status === 200) {
      responseHeaders.delete('set-cookie');
      responseHeaders.delete('cdn-cache-control');
      responseHeaders.set('cache-control', DOWNSTREAM_BOT_CACHE_CONTROL);
      responseHeaders.set('x-baci-bot-cache', 'partitioned-30m');
    }

    return new Response(
      request.method === 'HEAD' ? null : upstreamResponse.body,
      {
        headers: responseHeaders,
        status: upstreamResponse.status,
        statusText: upstreamResponse.statusText,
      }
    );
  };
}

const defaultHandler = createBotCacheHandler();

export default {
  fetch(request, env, ctx) {
    return defaultHandler(request, ctx, env?.COMPARISONS);
  },
};
