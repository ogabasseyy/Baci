import { type NextRequest, NextResponse } from 'next/server';
import { isLocalhost } from '@/lib/proxy/host';
import { applySecurityHeaders } from '@/lib/proxy/response-headers';
import {
  CASE_PRESERVING_PREFIXES,
  STATIC_FILES_REGEX,
  STOREFRONT_METADATA_CACHE_NON_HTML_EXTENSIONS_REGEX,
} from '@/lib/proxy/routing-constants';
import {
  getRouteType,
  isPublicMachineReadablePath,
} from '@/lib/proxy/routing-policy';

const PLATFORM_MARKDOWN_MIRROR_PATHS: Readonly<Record<string, string>> = {
  '/': '/index.html.md',
  '/features': '/features.md',
  '/onboarding': '/onboarding.md',
  '/pricing': '/pricing.md',
};

export const PLATFORM_MARKDOWN_ROUTE_PATHS = new Set<string>(
  Object.values(PLATFORM_MARKDOWN_MIRROR_PATHS)
);

/**
 * Storefront HTML-only first segments without `/api/llm/[...segments]` mirrors.
 * Staying on HTML avoids false 404s for negotiated requests and 404s `.md` URLs.
 */
export const STOREFRONT_HTML_ONLY_ROOT_SEGMENTS: ReadonlySet<string> =
  new Set<string>([
    'account',
    'admin',
    'app',
    'auth',
    'black-friday',
    'business',
    'cart',
    'checkout',
    'collections',
    'compare',
    'dashboard',
    'delete-account',
    'favicon.ico',
    'gift-cards',
    'imei-check',
    'login',
    'member-status',
    'my-account',
    'news-sitemap.xml',
    'order-success',
    'orders',
    'pages',
    'privacy',
    'privacy-policy',
    'product',
    'quiz',
    'receipts',
    'register',
    'repair',
    'repairs',
    'returns',
    'reviews',
    'santa-savings',
    'search',
    'shipping',
    'signup',
    'sitemap',
    'storefront',
    'swap',
    'terms',
    'terms-and-conditions',
    'terms-of-service',
    'track-order',
    'unlock-orders',
    'wallet',
    'warranty',
    'wishlist',
  ]);

export const STOREFRONT_STATIC_MARKDOWN_SEGMENTS: ReadonlySet<string> =
  new Set<string>(['about', 'blog', 'contact', 'faq']);

export const STOREFRONT_HTML_ONLY_BLOG_SUBROUTES: ReadonlySet<string> =
  new Set<string>([
    'author',
    'category',
    'feed.xml',
    'news-sitemap.xml',
    'rss.xml',
    'sitemap.xml',
  ]);

export const STOREFRONT_HTML_ONLY_CATEGORY_SUBROUTES: ReadonlySet<string> =
  new Set<string>(['best-under', 'brands', 'compare', 'graphics']);

/**
 * Classifies storefront paths backed by `/api/llm/[...segments]`:
 * `/` (home), `/{about|contact|faq|blog}`, `/{category}`, `/blog/{postSlug}`,
 * `/products/{productSlug}`, and `/{category}/{productSlug}` (no query params).
 * Dynamic merchant category slugs live at `/{category}`, so every static
 * storefront route folder under `(storefront)/[slug]/` is exhaustively
 * classified and enforced by `markdown-negotiation.test.ts`.
 */
export function isStorefrontMarkdownNegotiablePath(
  pathname: string,
  searchParams?: URLSearchParams
): boolean {
  if (searchParams && !searchParams.entries().next().done) {
    return false;
  }

  let normalized = pathname.replace(/\/+$/, '').toLowerCase() || '/';
  if (normalized.endsWith('/index.html.md')) {
    normalized = normalized.slice(0, -'/index.html.md'.length) || '/';
  } else if (normalized.endsWith('.md')) {
    if (normalized === '/.md' || normalized.endsWith('/.md')) return false;
    normalized = normalized.slice(0, -'.md'.length);
  }
  if (normalized === '/') return true;

  const segments = normalized.slice(1).split('/').filter(Boolean);
  if (segments.length === 1) {
    const [first] = segments;
    if (STOREFRONT_STATIC_MARKDOWN_SEGMENTS.has(first)) {
      return true;
    }
    return (
      first !== 'products' && !STOREFRONT_HTML_ONLY_ROOT_SEGMENTS.has(first)
    );
  }

  if (segments.length === 2) {
    const [first, second] = segments;
    if (first === 'blog') {
      return !STOREFRONT_HTML_ONLY_BLOG_SUBROUTES.has(second);
    }
    if (first === 'products') {
      return true;
    }
    if (
      STOREFRONT_STATIC_MARKDOWN_SEGMENTS.has(first) ||
      // /business is a single utility page. Its children still route to [category]/[productSlug].
      (first !== 'business' && STOREFRONT_HTML_ONLY_ROOT_SEGMENTS.has(first))
    ) {
      return false;
    }
    return !STOREFRONT_HTML_ONLY_CATEGORY_SUBROUTES.has(second);
  }

  return false;
}

const NEXT_ROUTER_REQUEST_HEADERS = [
  'rsc',
  'next-router-prefetch',
  'next-router-state-tree',
  'next-router-segment-prefetch',
] as const;

function parseQualityValue(params: readonly string[]): number {
  for (const param of params) {
    const trimmed = param.trim().toLowerCase();
    if (!trimmed.startsWith('q=')) continue;
    const parsed = Number.parseFloat(trimmed.slice(2));
    return Number.isFinite(parsed) ? Math.max(0, Math.min(1, parsed)) : 0;
  }
  return 1;
}

/** True when Accept explicitly requests `text/markdown` at >= HTML q-weight. */
export function acceptsMarkdown(acceptHeader: string | null): boolean {
  if (!acceptHeader?.toLowerCase().includes('text/markdown')) return false;

  let markdownQuality = -1;
  let exactHtmlQuality = -1;
  let textWildcardQuality = -1;
  let anyWildcardQuality = -1;

  for (const entry of acceptHeader.split(',')) {
    const [rawMediaType, ...params] = entry.split(';');
    const mediaType = rawMediaType?.trim().toLowerCase();
    if (!mediaType) continue;

    const quality = parseQualityValue(params);
    if (mediaType === 'text/markdown') {
      markdownQuality = Math.max(markdownQuality, quality);
    } else if (mediaType === 'text/html') {
      exactHtmlQuality = Math.max(exactHtmlQuality, quality);
    } else if (mediaType === 'text/*') {
      textWildcardQuality = Math.max(textWildcardQuality, quality);
    } else if (mediaType === '*/*') {
      anyWildcardQuality = Math.max(anyWildcardQuality, quality);
    }
  }

  if (markdownQuality <= 0) return false;
  const effectiveHtmlQuality =
    exactHtmlQuality >= 0
      ? exactHtmlQuality
      : textWildcardQuality >= 0
        ? textWildcardQuality
        : anyWildcardQuality;
  return effectiveHtmlQuality <= markdownQuality;
}

/** True for GET/HEAD explicit `.md` requests (case-insensitive). */
export function isExplicitMarkdownRequest(
  request: NextRequest,
  pathname: string
): boolean {
  return (
    (request.method === 'GET' || request.method === 'HEAD') &&
    pathname.toLowerCase().endsWith('.md')
  );
}

/** True when a request should negotiate to a route-specific markdown mirror. */
export function isMarkdownNegotiableRequest(
  request: NextRequest,
  pathname: string
): boolean {
  if (request.method !== 'GET' && request.method !== 'HEAD') return false;
  if (!acceptsMarkdown(request.headers.get('accept'))) return false;
  if (NEXT_ROUTER_REQUEST_HEADERS.some((h) => request.headers.has(h)))
    return false;

  const lowerPathname = pathname.toLowerCase();
  if (
    lowerPathname.startsWith('/.well-known/') ||
    lowerPathname === '/llms.txt' ||
    lowerPathname === '/llms-full.txt' ||
    lowerPathname.endsWith('.md') ||
    isPublicMachineReadablePath(pathname) ||
    STATIC_FILES_REGEX.test(lowerPathname) ||
    STOREFRONT_METADATA_CACHE_NON_HTML_EXTENSIONS_REGEX.test(lowerPathname)
  )
    return false;

  if (
    lowerPathname !== '/onboarding' &&
    CASE_PRESERVING_PREFIXES.some(
      (p) => lowerPathname === p || lowerPathname.startsWith(`${p}/`)
    )
  )
    return false;

  const routeType = getRouteType(pathname);
  if (routeType === 'api' || routeType === 'auth') return false;
  if (routeType === 'admin' && lowerPathname !== '/onboarding') return false;
  return true;
}

export function resolvePlatformMarkdownPath(pathname: string): string | null {
  const normalized = pathname.replace(/\/+$/, '').toLowerCase() || '/';
  return PLATFORM_MARKDOWN_MIRROR_PATHS[normalized] ?? null;
}

export function buildNegotiatedMarkdownNotFoundResponse(
  request: NextRequest,
  pathname = request.nextUrl.pathname,
  hostname = request.nextUrl.hostname,
  userAgent = request.headers.get('user-agent') ?? ''
): NextResponse {
  const body =
    request.method === 'HEAD'
      ? null
      : '# Not Found\n\nThe requested page could not be found.\n';

  const response = new NextResponse(body, {
    status: 404,
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Cache-Control': 'no-store',
      Vary: 'Accept',
      'X-Robots-Tag': 'noindex, noarchive',
    },
  });

  return applySecurityHeaders(
    response,
    pathname,
    userAgent,
    'api',
    isLocalhost(hostname),
    undefined,
    request,
    hostname,
    false,
    true
  );
}
