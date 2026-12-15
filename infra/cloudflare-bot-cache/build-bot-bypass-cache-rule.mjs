import { pathToFileURL } from 'node:url';
import {
  BOT_CACHE_BUCKET_VALUE,
  BOT_HTML_EDGE_TTL_SECONDS,
  CLOUDFLARE_RULE_LOWER_BOT_SUBSTRINGS,
  EXACT_PUBLIC_HTML_PATHS,
  PUBLIC_HTML_PATH_PREFIXES,
  STOREFRONT_METADATA_CACHE_BUCKET_QUERY_PARAM,
} from './bot-cache-policy.mjs';

export const CLOUDFLARE_FREE_EXPRESSION_MAX_LENGTH = 4096;
export const BOT_BYPASS_CACHE_RULE_REF =
  'bypass_shared_html_cache_for_metadata_blocking_bots';
export const BOT_PARTITIONED_CACHE_RULE_REF =
  'cache_partitioned_ogabassey_bot_html';

const BOT_BUCKET_QUERY = `${STOREFRONT_METADATA_CACHE_BUCKET_QUERY_PARAM}=${BOT_CACHE_BUCKET_VALUE}`;

function assertExpressionWithinFreeBudget(label, expression) {
  if (expression.length > CLOUDFLARE_FREE_EXPRESSION_MAX_LENGTH) {
    throw new Error(
      `Cloudflare Free rule expression budget exceeded for ${label}: ${expression.length} > ${CLOUDFLARE_FREE_EXPRESSION_MAX_LENGTH}`
    );
  }
}

export function buildMetadataBlockingBotUaRulePredicate() {
  return CLOUDFLARE_RULE_LOWER_BOT_SUBSTRINGS.map(
    (token) => `lower(http.user_agent) contains "${token}"`
  ).join(' or ');
}

function buildPublicHtmlPathPredicate() {
  const exactPaths = [...EXACT_PUBLIC_HTML_PATHS]
    .sort()
    .map((p) => `"${p}"`)
    .join(' ');
  const prefixPredicates = [...PUBLIC_HTML_PATH_PREFIXES]
    .sort()
    .map((prefix) =>
      prefix === '/blog/'
        ? '(starts_with(http.request.uri.path, "/blog/") and not starts_with(http.request.uri.path, "/blog/news-sitemap.xml"))'
        : `starts_with(http.request.uri.path, "${prefix}")`
    )
    .join(' or ');
  return `(http.request.uri.path in {${exactPaths}} or ${prefixPredicates})`;
}

/**
 * Cache Rule #7: Blocks ANY non-bucketed request from a metadata-blocking bot
 * from reading/writing the shared human streaming PPR zone cache entry.
 */
export function buildBotSharedCacheBypassRule() {
  const botPredicate = buildMetadataBlockingBotUaRulePredicate();
  const expression = `(http.host in {"ogabassey.com" "www.ogabassey.com" "blog.ogabassey.com"}) and (http.request.method in {"GET" "HEAD"}) and not (http.request.uri.query eq "${BOT_BUCKET_QUERY}") and not (http.request.uri.path contains ".") and (${botPredicate})`;

  assertExpressionWithinFreeBudget(BOT_BYPASS_CACHE_RULE_REF, expression);

  return {
    action: 'set_cache_settings',
    action_parameters: {
      cache: false,
    },
    description:
      'Prevent shared human PPR cache entries from serving to metadata-blocking bots on any non-bucketed URL',
    enabled: true,
    expression,
    ref: BOT_BYPASS_CACHE_RULE_REF,
  };
}

/**
 * Cache Rule #8: Explicitly enables 30m `override_origin` edge caching for the
 * Worker's partitioned `?__baci_metadata_cache_bucket=metadata-blocking`
 * subrequests so Cloudflare overrides origin `CDN-Cache-Control: private, no-store`
 * while keeping `vary` omitted (ignoring Next.js `Vary: RSC, ...` headers,
 * matching Rule #4's proven behavior).
 */
export function buildPartitionedBotHtmlCacheRule() {
  const pathPredicate = buildPublicHtmlPathPredicate();
  const expression = `(http.host in {"ogabassey.com" "www.ogabassey.com"}) and (http.request.method in {"GET" "HEAD"}) and (http.request.uri.query eq "${BOT_BUCKET_QUERY}") and not (lower(http.cookie) contains "auth-token") and not (http.cookie contains "__prerender_bypass") and not (http.cookie contains "__next_preview_data") and not (http.request.uri.path contains ".") and not (http.request.uri.path contains "/best-under/") and not ends_with(http.request.uri.path, "/opengraph-image") and not ends_with(http.request.uri.path, "/twitter-image") and not ends_with(http.request.uri.path, "/icon") and not ends_with(http.request.uri.path, "/apple-icon") and (len(http.request.headers["authorization"]) eq 0) and (len(http.request.headers["x-supabase-auth-token"]) eq 0) and (len(http.request.headers["rsc"]) eq 0) and (len(http.request.headers["next-router-prefetch"]) eq 0) and (len(http.request.headers["next-router-state-tree"]) eq 0) and (len(http.request.headers["next-router-segment-prefetch"]) eq 0) and (len(http.request.headers["next-url"]) eq 0) and not any(lower(http.request.headers["accept"][*])[*] contains "text/markdown") and not any(lower(http.request.headers["accept"][*])[*] contains "text/x-component") and ${pathPredicate}`;

  assertExpressionWithinFreeBudget(BOT_PARTITIONED_CACHE_RULE_REF, expression);

  return {
    action: 'set_cache_settings',
    action_parameters: {
      browser_ttl: { mode: 'respect_origin' },
      cache: true,
      cache_key: {
        cache_deception_armor: true,
        ignore_query_strings_order: true,
      },
      edge_ttl: {
        default: BOT_HTML_EDGE_TTL_SECONDS,
        mode: 'override_origin',
        status_code_ttl: [
          {
            status_code_range: { from: 200, to: 200 },
            value: BOT_HTML_EDGE_TTL_SECONDS,
          },
          { status_code_range: { from: 201, to: 399 }, value: -1 },
          { status_code_range: { from: 400, to: 499 }, value: 0 },
          { status_code_range: { from: 500, to: 599 }, value: -1 },
        ],
      },
    },
    description:
      'Cache Worker-partitioned metadata-blocking bot HTML for 30m (override origin CDN-Cache-Control: private, no-store; Smart Tiered Cache + host purge covered)',
    enabled: true,
    expression,
    ref: BOT_PARTITIONED_CACHE_RULE_REF,
  };
}

export function buildBotEdgeCacheRules() {
  return [buildBotSharedCacheBypassRule(), buildPartitionedBotHtmlCacheRule()];
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  console.log(JSON.stringify(buildBotEdgeCacheRules(), null, 2));
}
