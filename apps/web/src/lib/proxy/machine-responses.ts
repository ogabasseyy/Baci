import { type NextRequest, NextResponse } from 'next/server';
import { setMarkdownMirrorRequestHeader } from '@/lib/llms-markdown-mirror';
import { isLocalhost } from '@/lib/proxy/host';
import {
  appendVaryHeader,
  buildPostHogRelayRequestHeaders,
  buildProxyRequestHeaders,
} from '@/lib/proxy/request-headers';
import { applySecurityHeaders } from '@/lib/proxy/response-headers';
import { getRouteType } from '@/lib/proxy/routing-policy';

export const INDEXNOW_KEY_PATH = '/0751d5c882ab3d7c013ecbfe9e624d71.txt';

export const STOREFRONT_ROOT_SITEMAP_PATH = '/sitemap.xml';

export const STOREFRONT_ROOT_SITEMAP_REWRITE_PATH = '/sitemap/root.xml';

export function buildMerchantFeedPassThroughResponse({
  request,
  pathname,
  userAgent,
  hostname,
  customDomain,
  merchantSlug,
}: {
  request: NextRequest;
  pathname: string;
  userAgent: string;
  hostname: string;
  customDomain?: string;
  merchantSlug?: string | null;
}): NextResponse {
  const feedHeaders = buildProxyRequestHeaders(request);

  if (customDomain) {
    feedHeaders.set('x-custom-domain', customDomain);
    feedHeaders.set('x-merchant-domain', customDomain);
  }
  if (merchantSlug) {
    feedHeaders.set('x-merchant-slug', merchantSlug);
  }

  const response = NextResponse.next({
    request: {
      headers: feedHeaders,
    },
  });

  // Public machine-readable storefront contracts use the storefront security
  // profile: relaxed CSP is appropriate for storefront-scoped JSON/XML content.
  const routeType = getRouteType(pathname);
  const isLocal = isLocalhost(hostname);
  return applySecurityHeaders(
    response,
    pathname,
    userAgent,
    routeType,
    isLocal,
    undefined,
    request,
    hostname
  );
}

export function buildStorefrontRootSitemapRewriteResponse({
  request,
  pathname,
  userAgent,
  hostname,
  routeIdentifier,
  customDomain,
  merchantSlug,
}: {
  request: NextRequest;
  pathname: string;
  userAgent: string;
  hostname: string;
  routeIdentifier: string;
  customDomain?: string;
  merchantSlug?: string | null;
}): NextResponse {
  const sitemapUrl = request.nextUrl.clone();
  sitemapUrl.pathname = `/${routeIdentifier}${STOREFRONT_ROOT_SITEMAP_REWRITE_PATH}`;

  const sitemapHeaders = buildProxyRequestHeaders(request);
  if (customDomain) {
    sitemapHeaders.set('x-custom-domain', customDomain);
    sitemapHeaders.set('x-merchant-domain', customDomain);
  }
  if (merchantSlug) {
    sitemapHeaders.set('x-merchant-slug', merchantSlug);
  }

  const response = NextResponse.rewrite(sitemapUrl, {
    request: {
      headers: sitemapHeaders,
    },
  });

  return applySecurityHeaders(
    response,
    pathname,
    userAgent,
    'storefront',
    isLocalhost(hostname),
    undefined,
    request,
    hostname
  );
}

export function buildStorefrontFaviconRewriteResponse({
  request,
  pathname,
  userAgent,
  hostname,
  routeIdentifier,
  customDomain,
  merchantSlug,
}: {
  request: NextRequest;
  pathname: string;
  userAgent: string;
  hostname: string;
  routeIdentifier: string;
  customDomain?: string;
  merchantSlug?: string | null;
}): NextResponse {
  const faviconUrl = request.nextUrl.clone();
  faviconUrl.pathname = `/${routeIdentifier}/favicon.ico`;

  const faviconHeaders = buildProxyRequestHeaders(request);
  if (customDomain) {
    faviconHeaders.set('x-custom-domain', customDomain);
    faviconHeaders.set('x-merchant-domain', customDomain);
  }
  if (merchantSlug) {
    faviconHeaders.set('x-merchant-slug', merchantSlug);
  }

  const response = NextResponse.rewrite(faviconUrl, {
    request: {
      headers: faviconHeaders,
    },
  });

  return applySecurityHeaders(
    response,
    pathname,
    userAgent,
    'storefront',
    isLocalhost(hostname),
    undefined,
    request,
    hostname
  );
}

export function buildPostHogRelayPassThroughResponse(
  request: NextRequest,
  pathname: string,
  userAgent: string,
  hostname: string
): NextResponse {
  const requestHeaders = buildPostHogRelayRequestHeaders(request);
  const response = NextResponse.next({
    request: {
      headers: requestHeaders,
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
    hostname
  );
}

export function buildLlmMarkdownRewriteResponse({
  request,
  targetPathname,
  headers,
  pathname = request.nextUrl.pathname,
  hostname = request.nextUrl.hostname,
  userAgent = request.headers.get('user-agent') ?? '',
}: {
  request: NextRequest;
  targetPathname: string;
  headers: Headers;
  pathname?: string;
  hostname?: string;
  userAgent?: string;
}): NextResponse {
  const url = request.nextUrl.clone();
  url.pathname = targetPathname;
  // Only explicit `.md` URLs are mirrors that must be noindexed; negotiated
  // markdown on the canonical URL must not be. Also strips spoofed values.
  setMarkdownMirrorRequestHeader(headers, pathname);

  const response = NextResponse.rewrite(url, {
    request: { headers },
  });
  appendVaryHeader(response, 'Accept');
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

const STATIC_LLM_FIRST_SEGMENTS = new Set([
  'about',
  'blog',
  'contact',
  'faq',
  'products',
]);

export function toLlmApiPath(pathname: string, slug: string): string {
  // Strip trailing /index.html.md or .md suffix case-insensitively
  let clean = pathname;
  const lowerClean = clean.toLowerCase();
  if (lowerClean.endsWith('/index.html.md')) {
    clean = clean.slice(0, -'/index.html.md'.length);
  } else if (lowerClean.endsWith('.md')) {
    clean = clean.slice(0, -'.md'.length);
  }

  // Remove leading and trailing slashes
  clean = clean.replace(/^\/+|\/+$/g, '');
  if (!clean) {
    return `/api/llm/${slug}`;
  }

  // Normalize known static markdown segments case-insensitively so mixed-case
  // requests such as `/About.MD` or `/Blog/post` route to their static handler.
  const parts = clean.split('/');
  const lowerFirst = parts[0]?.toLowerCase() ?? '';
  if (STATIC_LLM_FIRST_SEGMENTS.has(lowerFirst)) {
    parts[0] = lowerFirst;
  }

  // Build the API path
  return `/api/llm/${slug}/${parts.join('/')}`;
}
