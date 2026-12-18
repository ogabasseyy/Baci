// Bot-partitioned HTML edge cache policy for Cloudflare Free zones.
// Must remain in strict lockstep with:
//   - apps/web/src/config/storefront-metadata-cache-bots.ts
//   - apps/web/src/config/storefront-cache.ts (cacheableCategorySegments)
// (enforced by worker.test.mjs parity assertions).

export const STOREFRONT_METADATA_CACHE_BUCKET_QUERY_PARAM =
  '__baci_metadata_cache_bucket';
export const BOT_CACHE_BUCKET_VALUE = 'metadata-blocking';
export const BOT_HTML_EDGE_TTL_SECONDS = 1800;

export const ELIGIBLE_STOREFRONT_HOSTS = new Set([
  'ogabassey.com',
  'www.ogabassey.com',
]);

export const NEXT_DOM_METADATA_BOT_USER_AGENT_PATTERN = '.*Googlebot';

export const NEXT_HTML_LIMITED_METADATA_BOT_USER_AGENT_PATTERN = String.raw`[\w-]+-Google|Google-[\w-]+|Chrome-Lighthouse|Slurp|DuckDuckBot|baiduspider|yandex|sogou|bitlybot|tumblr|vkShare|quora link preview|redditbot|ia_archiver|Bingbot|BingPreview|applebot|facebookexternalhit|facebookcatalog|Twitterbot|LinkedInBot|Slackbot|Discordbot|WhatsApp|SkypeUriPreview|Yeti|googleweblight`;

export const AI_HTML_LIMITED_METADATA_BOT_USER_AGENT_TOKENS = [
  'GPTBot',
  'ChatGPT-User',
  'OAI-SearchBot',
  'OAI-AdsBot',
  'ClaudeBot',
  'Claude-User',
  'Claude-SearchBot',
  'PerplexityBot',
  'Perplexity-User',
  'Meta-ExternalAgent',
  'Meta-ExternalFetcher',
  'Bytespider',
  'CCBot',
];

export const SEO_AUDIT_HTML_LIMITED_METADATA_BOT_USER_AGENT_TOKENS = [
  'SiteAuditBot',
  'SemrushBot',
  'AhrefsBot',
  'AhrefsSiteAudit',
  'Screaming Frog SEO Spider',
  'rogerbot',
  'DotBot',
];

export const STOREFRONT_METADATA_BLOCKING_BOT_USER_AGENT_REGEX = new RegExp(
  [
    NEXT_DOM_METADATA_BOT_USER_AGENT_PATTERN,
    NEXT_HTML_LIMITED_METADATA_BOT_USER_AGENT_PATTERN,
    AI_HTML_LIMITED_METADATA_BOT_USER_AGENT_TOKENS.join('|'),
    SEO_AUDIT_HTML_LIMITED_METADATA_BOT_USER_AGENT_TOKENS.join('|'),
  ].join('|'),
  'i'
);

export const CLOUDFLARE_RULE_LOWER_BOT_SUBSTRINGS = [
  'googlebot',
  '-google',
  'google-',
  'chrome-lighthouse',
  'slurp',
  'duckduckbot',
  'baiduspider',
  'yandex',
  'sogou',
  'bitlybot',
  'tumblr',
  'vkshare',
  'quora link preview',
  'redditbot',
  'ia_archiver',
  'bingbot',
  'bingpreview',
  'applebot',
  'facebookexternalhit',
  'facebookcatalog',
  'twitterbot',
  'linkedinbot',
  'slackbot',
  'discordbot',
  'whatsapp',
  'skypeuripreview',
  'yeti',
  'googleweblight',
  ...AI_HTML_LIMITED_METADATA_BOT_USER_AGENT_TOKENS.map((t) => t.toLowerCase()),
  ...SEO_AUDIT_HTML_LIMITED_METADATA_BOT_USER_AGENT_TOKENS.map((t) =>
    t.toLowerCase()
  ),
];

export const OGABASSEY_CACHEABLE_CATEGORY_SEGMENTS = [
  'accessories',
  'audio',
  'childrens-tablets',
  'desktops',
  'earbuds',
  'gaming',
  'gaming-accessories',
  'gaming-consoles',
  'gaming-laptops',
  'gift-cards',
  'laptops',
  'lg-tvs',
  'monitors',
  'nintendo-switch',
  'nintendo-switch-2',
  'playstation-4',
  'playstation-5',
  'portable-gaming',
  'printers',
  'samsung-tvs',
  'smartphones',
  'smartwatches',
  'soundbars',
  'tablets',
  'vr-headsets',
  'wearables',
  'xbox',
];

export const STATIC_PUBLIC_STOREFRONT_PATHS = [
  '/',
  '/about',
  '/blog',
  '/compare',
  '/contact',
  '/faq',
  '/imei-check',
  '/imei-check/blacklist',
  '/imei-check/icloud',
  '/imei-check/phone-model',
  '/imei-check/samsung',
  '/imei-check/sim-lock',
  '/imei-check/tecno-infinix-itel',
  '/privacy',
  '/privacy-policy',
  '/products',
  '/returns',
  '/shipping',
  '/terms',
  '/terms-and-conditions',
  '/terms-of-service',
  '/warranty',
];

export const EXACT_PUBLIC_HTML_PATHS = new Set([
  ...STATIC_PUBLIC_STOREFRONT_PATHS,
  ...OGABASSEY_CACHEABLE_CATEGORY_SEGMENTS.map((segment) => `/${segment}`),
]);

export const PUBLIC_HTML_PATH_PREFIXES = [
  '/blog/',
  '/compare/',
  '/products/',
  ...OGABASSEY_CACHEABLE_CATEGORY_SEGMENTS.map((segment) => `/${segment}/`),
];

const BYPASS_REQUEST_HEADERS = [
  'authorization',
  'x-supabase-auth-token',
  'rsc',
  'next-router-prefetch',
  'next-router-state-tree',
  'next-router-segment-prefetch',
  'next-url',
];

export function buildCloudflareBotExclusionExpression() {
  const predicates = CLOUDFLARE_RULE_LOWER_BOT_SUBSTRINGS.map(
    (token) => `lower(http.user_agent) contains "${token}"`
  );
  return `not (${predicates.join(' or ')})`;
}

export function isMetadataBlockingBotUserAgent(userAgent = '') {
  return STOREFRONT_METADATA_BLOCKING_BOT_USER_AGENT_REGEX.test(userAgent);
}

const NON_HTML_METADATA_IMAGE_SUFFIXES = [
  '/opengraph-image',
  '/twitter-image',
  '/icon',
  '/apple-icon',
];

export function isCacheablePublicStorefrontHtmlPath(pathname) {
  if (
    !pathname ||
    pathname.includes('.') ||
    pathname.includes('/best-under/') ||
    pathname.startsWith('/blog/news-sitemap') ||
    (pathname.length > 1 && pathname.endsWith('/')) ||
    NON_HTML_METADATA_IMAGE_SUFFIXES.some((suffix) => pathname.endsWith(suffix))
  ) {
    return false;
  }

  if (EXACT_PUBLIC_HTML_PATHS.has(pathname)) {
    return true;
  }

  return PUBLIC_HTML_PATH_PREFIXES.some((prefix) =>
    pathname.startsWith(prefix)
  );
}

function hasDisqualifyingCookie(cookieHeader = '') {
  if (!cookieHeader) {
    return false;
  }
  const lower = cookieHeader.toLowerCase();
  return (
    lower.includes('auth-token') ||
    cookieHeader.includes('__prerender_bypass') ||
    cookieHeader.includes('__next_preview_data')
  );
}

export function isEligibleBotHtmlCacheRequest(request) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return false;
  }

  const url = new URL(request.url);
  if (
    url.search !== '' ||
    !ELIGIBLE_STOREFRONT_HOSTS.has(url.hostname.toLowerCase()) ||
    !isCacheablePublicStorefrontHtmlPath(url.pathname)
  ) {
    return false;
  }

  return (
    allowsPublicHtmlHeaders(request.headers) &&
    isMetadataBlockingBotUserAgent(request.headers.get('user-agent') || '')
  );
}

export function allowsPublicHtmlHeaders(headers) {
  for (const headerName of BYPASS_REQUEST_HEADERS) {
    if (headers.has(headerName)) {
      return false;
    }
  }

  const accept = (headers.get('accept') || '').toLowerCase();
  if (
    accept.includes('text/markdown') ||
    accept.includes('text/x-component') ||
    hasDisqualifyingCookie(headers.get('cookie') || '')
  ) {
    return false;
  }

  return true;
}
