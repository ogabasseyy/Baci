import { AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS } from '@/config/agentic-payment-discovery-cache';
import { buildCanonicalLinkHeader } from '@/lib/llms-markdown-mirror';

const CACHE_CONTROL = 'public, max-age=3600, s-maxage=3600';

interface MarkdownResponseOptions {
  noStore?: boolean;
  /**
   * Set ONLY for explicit `.md` mirror URLs: adds `noindex` and an HTTP
   * canonical `Link` to the HTML page. Never set for negotiated markdown on
   * the canonical URL, or the indexed HTML page itself could be dropped.
   */
  mirrorCanonicalUrl?: string;
  /**
   * Additional request header names to include in `Vary` alongside `Accept`
   * (for example, to partition shared caches between explicit mirrors and
   * negotiated canonical-URL responses).
   */
  varyHeaders?: readonly string[];
}

function buildVaryHeaderValue(extraHeaders?: readonly string[]): string {
  const seen = new Set<string>(['accept']);
  const values = ['Accept'];
  for (const header of extraHeaders ?? []) {
    const trimmed = header.trim();
    const key = trimmed.toLowerCase();
    if (!trimmed || seen.has(key)) continue;
    seen.add(key);
    values.push(trimmed);
  }
  return values.join(', ');
}

function createMarkdownResponse(
  body: string,
  options?: MarkdownResponseOptions
): Response {
  const cacheHeaders = options?.noStore
    ? AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS
    : { 'Cache-Control': CACHE_CONTROL };
  const canonicalLink = options?.mirrorCanonicalUrl
    ? buildCanonicalLinkHeader(options.mirrorCanonicalUrl)
    : null;
  const indexingHeaders: Record<string, string> = options?.mirrorCanonicalUrl
    ? { 'X-Robots-Tag': 'noindex, noarchive' }
    : { 'X-Robots-Tag': 'noarchive' };
  if (canonicalLink) {
    indexingHeaders.Link = canonicalLink;
  }

  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      ...cacheHeaders,
      Vary: buildVaryHeaderValue(options?.varyHeaders),
      ...indexingHeaders,
    },
  });
}

export function markdownResponse(
  body: string,
  options?: MarkdownResponseOptions
): Response {
  return createMarkdownResponse(body, options);
}

export function notFoundMarkdownResponse(
  message: string,
  options?: { noStore?: boolean }
): Response {
  const cacheHeaders = options?.noStore
    ? AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS
    : { 'Cache-Control': 'public, max-age=60, s-maxage=60' };

  return new Response(message, {
    status: 404,
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      ...cacheHeaders,
      Vary: 'Accept',
      'X-Robots-Tag': 'noindex, noarchive',
    },
  });
}

/**
 * Transient-unavailability response for markdown endpoints (PR4b review r5).
 *
 * A read that cannot produce the COMPLETE payload must never be reported as a
 * 404: telling a crawler or LLM ingester that a valid category does not exist
 * deindexes it on a transient database blip. 503 is the retryable signal, and
 * it is explicitly `no-store` so neither the CDN nor a client caches the
 * failure.
 *
 * Deliberately carries NO `noindex` (PR4b review r6). A crawler or LLM ingester
 * that honours `X-Robots-Tag: noindex` would DROP the URL during the very
 * outage this response exists to ride out — which defeats the whole point of a
 * retryable 503. `noindex` belongs only on genuinely degraded 200s (see the
 * category route's `robots` handling), never on a 5xx that means "come back
 * later". `noarchive` is kept: it suppresses cached-copy display without
 * removing the URL from the index.
 */
export function unavailableMarkdownResponse(message: string): Response {
  return new Response(message, {
    status: 503,
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Cache-Control': 'no-store',
      'Retry-After': '60',
      Vary: 'Accept',
      'X-Robots-Tag': 'noarchive',
    },
  });
}

export {
  buildBlogIndexMarkdown,
  buildBlogPostMarkdown,
} from '@/lib/llms-markdown-blog';
export {
  buildPlatformFeaturesMarkdown,
  buildPlatformHomeMarkdown,
  buildPlatformOnboardingMarkdown,
  buildPlatformPricingMarkdown,
} from '@/lib/llms-markdown-platform';
export {
  buildCategoryMarkdown,
  buildProductMarkdown,
  buildStorefrontAboutMarkdown,
  buildStorefrontContactMarkdown,
  buildStorefrontFaqMarkdown,
  buildStorefrontHomeMarkdown,
} from '@/lib/llms-markdown-storefront';
