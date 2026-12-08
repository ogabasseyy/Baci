import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import {
  extractSubdomain,
  isLocalhost,
  isPlatformHost,
  isRootDomain,
  isValidSubdomain,
  isVercelPreview,
  normalizeHostname,
  RESERVED_SUBDOMAINS,
  ROOT_DOMAIN,
} from '@/lib/proxy/host';
import {
  buildLlmMarkdownRewriteResponse,
  buildMerchantFeedPassThroughResponse,
  INDEXNOW_KEY_PATH,
  toLlmApiPath,
} from '@/lib/proxy/machine-responses';
import {
  buildNegotiatedMarkdownNotFoundResponse,
  isMarkdownNegotiableRequest,
  isStorefrontMarkdownNegotiablePath,
  PLATFORM_MARKDOWN_ROUTE_PATHS,
  resolvePlatformMarkdownPath,
} from '@/lib/proxy/markdown-negotiation';
import {
  lowercaseStorefrontPathname,
  normalizeCacheSafeStorefrontPathname,
} from '@/lib/proxy/path-normalization';
import { applySecurityHeaders } from '@/lib/proxy/response-headers';
import { resolveRetiredSlugRedirect } from '@/lib/proxy/retired-slug';
import {
  CASE_PRESERVING_PREFIXES,
  PLATFORM_ROOT_ROUTE_SEGMENTS,
  STATIC_FILES_REGEX,
} from '@/lib/proxy/routing-constants';
import {
  isPublicMachineReadablePath,
  matchesMainAppRoute,
} from '@/lib/proxy/routing-policy';
import { appendVaryHeader, buildProxyRequestHeaders } from './request-headers';

// Lowercase ASCII without escapes cannot change under either normalizer.
const STOREFRONT_PATH_CANONICALIZATION_CANDIDATE = /[%A-Z\u0080-\uffff]/;

/** Runs the post-legacy platform-only and canonical path routing stage. */
export async function runPlatformRoutingStage(
  request: NextRequest,
  pathname: string,
  hostname: string,
  userAgent: string
): Promise<NextResponse | null> {
  if (
    pathname.startsWith('/.well-known/') &&
    !isPublicMachineReadablePath(pathname)
  ) {
    return NextResponse.next({
      request: { headers: buildProxyRequestHeaders(request) },
    });
  }
  if (isPlatformHost(hostname) && isPublicMachineReadablePath(pathname)) {
    return buildMerchantFeedPassThroughResponse({
      request,
      pathname,
      userAgent,
      hostname,
    });
  }
  if (pathname === '/llms.txt' || pathname === '/llms-full.txt') {
    if (!isLocalhost(hostname)) {
      const llmsSlug = extractSubdomain(
        normalizeHostname(hostname),
        ROOT_DOMAIN
      );
      if (llmsSlug && !RESERVED_SUBDOMAINS.has(llmsSlug)) {
        const aliasRedirect = await resolveRetiredSlugRedirect(
          llmsSlug,
          pathname,
          request.nextUrl.search,
          request.method
        );
        if (aliasRedirect) return NextResponse.redirect(aliasRedirect, 302);
      }
    }
    return NextResponse.next({
      request: { headers: buildProxyRequestHeaders(request) },
    });
  }
  if (
    pathname === INDEXNOW_KEY_PATH &&
    (isRootDomain(hostname, ROOT_DOMAIN) || isVercelPreview(hostname))
  )
    return NextResponse.next({
      request: { headers: buildProxyRequestHeaders(request) },
    });

  if (
    isPlatformHost(hostname) &&
    pathname.endsWith('.md') &&
    !pathname.startsWith('/api') &&
    !pathname.startsWith('/_next')
  ) {
    if (PLATFORM_MARKDOWN_ROUTE_PATHS.has(pathname.toLowerCase())) {
      const response = NextResponse.next({
        request: { headers: buildProxyRequestHeaders(request) },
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

    const segments = pathname.split('/').filter(Boolean);
    if (segments.length >= 1) {
      const slug = segments[0];
      const normalizedSlug =
        segments.length === 1 && slug.toLowerCase().endsWith('.md')
          ? slug.slice(0, -'.md'.length)
          : slug;
      const rest = pathname.slice(`/${slug}`.length);
      if (
        !normalizedSlug ||
        !isValidSubdomain(normalizedSlug) ||
        RESERVED_SUBDOMAINS.has(normalizedSlug.toLowerCase()) ||
        PLATFORM_ROOT_ROUTE_SEGMENTS.has(normalizedSlug.toLowerCase()) ||
        !isStorefrontMarkdownNegotiablePath(
          rest || '/',
          request.nextUrl.searchParams
        )
      ) {
        return buildNegotiatedMarkdownNotFoundResponse(
          request,
          pathname,
          hostname,
          userAgent
        );
      }
      const aliasRedirect = await resolveRetiredSlugRedirect(
        normalizedSlug,
        rest || '/',
        request.nextUrl.search,
        request.method
      );
      if (aliasRedirect) return NextResponse.redirect(aliasRedirect, 302);
      return buildLlmMarkdownRewriteResponse({
        request,
        targetPathname: toLlmApiPath(rest, normalizedSlug),
        headers: buildProxyRequestHeaders(request),
        pathname,
        hostname,
        userAgent,
      });
    }
  }

  if (
    isPlatformHost(hostname) &&
    isMarkdownNegotiableRequest(request, pathname)
  ) {
    const platformMirrorPath = resolvePlatformMarkdownPath(pathname);
    if (platformMirrorPath) {
      return buildLlmMarkdownRewriteResponse({
        request,
        targetPathname: platformMirrorPath,
        headers: buildProxyRequestHeaders(request),
        pathname,
        hostname,
        userAgent,
      });
    }

    const segments = pathname.split('/').filter(Boolean);
    const slug = segments[0];
    if (slug && PLATFORM_ROOT_ROUTE_SEGMENTS.has(slug.toLowerCase())) {
      // Valid single- or multi-segment platform HTML route without a markdown
      // mirror (e.g. /about, /blog/<post>, /for/<audience>, /products/<slug>):
      // serve HTML (or Next.js's own 404) instead of falsely returning a
      // markdown 404.
      return null;
    }

    if (
      slug &&
      isValidSubdomain(slug) &&
      !RESERVED_SUBDOMAINS.has(slug) &&
      !PLATFORM_ROOT_ROUTE_SEGMENTS.has(slug.toLowerCase())
    ) {
      const rest = pathname.slice(`/${slug}`.length) || '/';
      if (
        !isStorefrontMarkdownNegotiablePath(rest, request.nextUrl.searchParams)
      ) {
        return null;
      }
      const aliasRedirect = await resolveRetiredSlugRedirect(
        slug,
        rest,
        request.nextUrl.search,
        request.method
      );
      if (aliasRedirect) return NextResponse.redirect(aliasRedirect, 302);

      return buildLlmMarkdownRewriteResponse({
        request,
        targetPathname: toLlmApiPath(rest, slug),
        headers: buildProxyRequestHeaders(request),
        pathname,
        hostname,
        userAgent,
      });
    }

    return buildNegotiatedMarkdownNotFoundResponse(
      request,
      pathname,
      hostname,
      userAgent
    );
  }

  return null;
}

/** Prevents an async boundary on ordinary document and API requests. */
export function isPlatformSpecialRoutingEligible(
  pathname: string,
  hostname: string,
  request?: NextRequest
): boolean {
  return (
    pathname.startsWith('/.well-known/') ||
    isPublicMachineReadablePath(pathname) ||
    pathname === '/llms.txt' ||
    pathname === '/llms-full.txt' ||
    pathname === INDEXNOW_KEY_PATH ||
    (isPlatformHost(hostname) &&
      (pathname.endsWith('.md') ||
        Boolean(request && isMarkdownNegotiableRequest(request, pathname))))
  );
}

/** Runs the synchronous canonical path and main-app host guards. */
export function runPlatformCanonicalRoutingStage(
  request: NextRequest,
  pathname: string,
  hostname: string
): NextResponse | null {
  const lowerPathname = pathname.toLowerCase();
  const hasCanonicalizationCandidate =
    STOREFRONT_PATH_CANONICALIZATION_CANDIDATE.test(pathname);
  const isWellKnownPassthrough = lowerPathname.startsWith('/.well-known/');
  const isLlmsPassthrough =
    lowerPathname === '/llms.txt' || lowerPathname === '/llms-full.txt';
  const isStaticFile = STATIC_FILES_REGEX.test(lowerPathname);
  const isNonStorefrontPrefix = CASE_PRESERVING_PREFIXES.some(
    (prefix) =>
      lowerPathname === prefix || lowerPathname.startsWith(`${prefix}/`)
  );
  const cacheSafeStorefrontPathname = hasCanonicalizationCandidate
    ? normalizeCacheSafeStorefrontPathname(new URL(request.url).pathname)
    : null;
  if (
    cacheSafeStorefrontPathname &&
    !isNonStorefrontPrefix &&
    !isStaticFile &&
    !isWellKnownPassthrough &&
    !isLlmsPassthrough
  ) {
    return NextResponse.redirect(
      new URL(
        cacheSafeStorefrontPathname + request.nextUrl.search,
        request.url
      ),
      308
    );
  }
  const normalizedStorefrontPathname = hasCanonicalizationCandidate
    ? lowercaseStorefrontPathname(pathname)
    : pathname;
  if (
    pathname !== normalizedStorefrontPathname &&
    !isNonStorefrontPrefix &&
    !isStaticFile &&
    !isWellKnownPassthrough &&
    !isLlmsPassthrough
  ) {
    return NextResponse.redirect(
      new URL(
        normalizedStorefrontPathname + request.nextUrl.search,
        request.url
      ),
      308
    );
  }
  const platformRouteSubdomain =
    hostname && !isLocalhost(hostname)
      ? extractSubdomain(hostname, ROOT_DOMAIN)
      : null;
  return platformRouteSubdomain && matchesMainAppRoute(pathname)
    ? NextResponse.redirect(new URL(pathname, `https://${ROOT_DOMAIN}`))
    : null;
}
