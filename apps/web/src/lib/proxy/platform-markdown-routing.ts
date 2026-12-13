import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { setMarkdownMirrorRequestHeader } from '@/lib/llms-markdown-mirror';
import {
  isLocalhost,
  isPlatformHost,
  isValidSubdomain,
  RESERVED_SUBDOMAINS,
} from '@/lib/proxy/host';
import {
  buildLlmMarkdownRewriteResponse,
  toLlmApiPath,
} from '@/lib/proxy/machine-responses';
import {
  buildNegotiatedMarkdownNotFoundResponse,
  isExplicitMarkdownRequest,
  isMarkdownNegotiableRequest,
  isStorefrontMarkdownNegotiablePath,
  PLATFORM_MARKDOWN_ROUTE_PATHS,
  resolvePlatformMarkdownPath,
} from '@/lib/proxy/markdown-negotiation';
import { applySecurityHeaders } from '@/lib/proxy/response-headers';
import { resolveRetiredSlugRedirect } from '@/lib/proxy/retired-slug';
import { PLATFORM_ROOT_ROUTE_SEGMENTS } from '@/lib/proxy/routing-constants';
import { matchesMainAppRoute } from '@/lib/proxy/routing-policy';
import { appendVaryHeader, buildProxyRequestHeaders } from './request-headers';

function isPlatformRootOrMainAppSegment(segment: string): boolean {
  const normalized = segment.toLowerCase();
  return (
    PLATFORM_ROOT_ROUTE_SEGMENTS.has(normalized) ||
    matchesMainAppRoute(`/${normalized}`)
  );
}

/** True when a platform host request enters the explicit or negotiated markdown branch. */
export function isPlatformMarkdownRoutingEligible(
  pathname: string,
  hostname: string,
  request?: NextRequest
): boolean {
  if (!isPlatformHost(hostname)) {
    return false;
  }

  if (request) {
    return (
      isExplicitMarkdownRequest(request, pathname) ||
      isMarkdownNegotiableRequest(request, pathname)
    );
  }

  return pathname.toLowerCase().endsWith('.md');
}

/** Handles explicit `.md` and `Accept: text/markdown` routes on platform hosts. */
export async function runPlatformMarkdownRoutingStage(
  request: NextRequest,
  pathname: string,
  hostname: string,
  userAgent: string
): Promise<NextResponse | null> {
  if (!isPlatformHost(hostname)) {
    return null;
  }

  const lowerPathname = pathname.toLowerCase();
  if (
    isExplicitMarkdownRequest(request, pathname) &&
    !lowerPathname.startsWith('/api') &&
    !lowerPathname.startsWith('/_next')
  ) {
    if (PLATFORM_MARKDOWN_ROUTE_PATHS.has(lowerPathname)) {
      if (pathname !== lowerPathname) {
        return buildLlmMarkdownRewriteResponse({
          request,
          targetPathname: lowerPathname,
          headers: buildProxyRequestHeaders(request),
          pathname,
          hostname,
          userAgent,
        });
      }

      const headers = buildProxyRequestHeaders(request);
      setMarkdownMirrorRequestHeader(headers, pathname);
      const response = NextResponse.next({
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

    const segments = pathname.split('/').filter(Boolean);
    if (segments.length >= 1) {
      const slug = segments[0];
      const normalizedSlug = (
        segments.length === 1 && slug.toLowerCase().endsWith('.md')
          ? slug.slice(0, -'.md'.length)
          : slug
      ).toLowerCase();
      const rest = pathname.slice(`/${slug}`.length);
      if (
        !normalizedSlug ||
        !isValidSubdomain(normalizedSlug) ||
        RESERVED_SUBDOMAINS.has(normalizedSlug) ||
        isPlatformRootOrMainAppSegment(normalizedSlug) ||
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

  if (!isMarkdownNegotiableRequest(request, pathname)) {
    return null;
  }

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
  if (slug && isPlatformRootOrMainAppSegment(slug)) {
    // Valid platform HTML route without a markdown mirror (e.g. /about,
    // /blog/<post>, /dashboard, /for/<audience>, /products/<slug>, /staff):
    // stay on HTML.
    return null;
  }

  const normalizedSlug = slug?.toLowerCase();
  if (
    slug &&
    normalizedSlug &&
    isValidSubdomain(normalizedSlug) &&
    !RESERVED_SUBDOMAINS.has(normalizedSlug) &&
    !isPlatformRootOrMainAppSegment(normalizedSlug)
  ) {
    const rest = pathname.slice(`/${slug}`.length) || '/';
    if (
      !isStorefrontMarkdownNegotiablePath(rest, request.nextUrl.searchParams)
    ) {
      return null;
    }
    const aliasRedirect = await resolveRetiredSlugRedirect(
      normalizedSlug,
      rest,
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

  return buildNegotiatedMarkdownNotFoundResponse(
    request,
    pathname,
    hostname,
    userAgent
  );
}
