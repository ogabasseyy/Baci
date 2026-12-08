import { type NextRequest, NextResponse } from 'next/server';
import { getCustomDomainForSlug } from '@/lib/domain-cache-simple';
import { buildSubdomainApiResponse } from '@/lib/proxy/api-alias';
import {
  buildReversibleEdgeStorefrontRedirect,
  getEdgeStorefrontRoutingForSlug,
} from '@/lib/proxy/edge-storefront-routing';
import {
  extractLocalhostSubdomain,
  extractSubdomain,
  isLocalhost,
  isVercelPreview,
  normalizeHostname,
  RESERVED_SUBDOMAINS,
  ROOT_DOMAIN,
} from '@/lib/proxy/host';
import {
  buildLlmMarkdownRewriteResponse,
  buildMerchantFeedPassThroughResponse,
  buildStorefrontFaviconRewriteResponse,
  buildStorefrontRootSitemapRewriteResponse,
  STOREFRONT_ROOT_SITEMAP_PATH,
  toLlmApiPath,
} from '@/lib/proxy/machine-responses';
import {
  buildNegotiatedMarkdownNotFoundResponse,
  isExplicitMarkdownRequest,
  isMarkdownNegotiableRequest,
  isStorefrontMarkdownNegotiablePath,
} from '@/lib/proxy/markdown-negotiation';
import { annotateMerchantTrace } from '@/lib/proxy/merchant-tracing';
import {
  buildProxyRequestHeaders,
  setStorefrontMetadataCacheBucketSearchParam,
} from '@/lib/proxy/request-headers';
import { applySecurityHeaders } from '@/lib/proxy/response-headers';
import { resolveRetiredSlugRedirect } from '@/lib/proxy/retired-slug';
import { STOREFRONT_METADATA_CACHE_NON_SEO_SEGMENTS } from '@/lib/proxy/routing-constants';
import {
  getRouteType,
  isBrilStashFeedPath,
  isPublicMachineReadablePath,
  matchesMainAppRoute,
  shouldPartitionStorefrontMetadataCache,
} from '@/lib/proxy/routing-policy';
import { runStorefrontPreflight } from '@/lib/proxy/storefront-preflight';
import { buildLegacyTermsAliasRedirectResponse } from '@/lib/proxy/terms-redirects';
import { getCurrentSlugForAlias } from '@/lib/slug-alias-cache';
import { applyOwnedOxygenDocumentPolicy } from './oxygen-owned-document';

export function getRequestSubdomain(hostname: string): string | null {
  return isLocalhost(hostname)
    ? extractLocalhostSubdomain(hostname)
    : extractSubdomain(hostname, ROOT_DOMAIN);
}

function decorate(
  response: NextResponse,
  request: NextRequest,
  pathname: string,
  hostname: string,
  userAgent: string
): NextResponse {
  return applySecurityHeaders(
    response,
    pathname,
    userAgent,
    getRouteType(pathname),
    isLocalhost(hostname),
    undefined,
    request,
    hostname
  );
}

function annotateSubdomainTrace(subdomain: string, hostname: string): void {
  const normalized = normalizeHostname(hostname).replace(/^www\./, '');
  annotateMerchantTrace(
    subdomain,
    normalized !== ROOT_DOMAIN &&
      !isLocalhost(hostname) &&
      !isVercelPreview(hostname)
      ? normalized
      : ''
  );
}

const TRUSTED_PLATFORM_COMMERCE_SEGMENTS = new Set([
  ...STOREFRONT_METADATA_CACHE_NON_SEO_SEGMENTS,
  'gift-cards',
]);

function isTrustedPlatformCommercePath(pathname: string): boolean {
  const firstSegment = pathname.split('/').filter(Boolean)[0]?.toLowerCase();
  return Boolean(
    firstSegment && TRUSTED_PLATFORM_COMMERCE_SEGMENTS.has(firstSegment)
  );
}

/** Runs the reserved-alias and storefront subdomain branches in their former order. */
async function runSubdomainRoutingInternal(
  request: NextRequest,
  pathname: string,
  hostname: string,
  userAgent: string,
  subdomain: string | null
): Promise<NextResponse | null> {
  if (!subdomain || isBrilStashFeedPath(pathname)) return null;
  annotateSubdomainTrace(subdomain, hostname);
  if (RESERVED_SUBDOMAINS.has(subdomain) && !isLocalhost(hostname)) {
    if (pathname.startsWith('/api')) {
      const current = await getCurrentSlugForAlias(subdomain);
      if (current && current !== subdomain)
        return buildSubdomainApiResponse(
          request,
          subdomain,
          hostname,
          userAgent
        );
    } else if (matchesMainAppRoute(pathname)) {
      return NextResponse.redirect(new URL(pathname, `https://${ROOT_DOMAIN}`));
    } else {
      const redirect = await resolveRetiredSlugRedirect(
        subdomain,
        pathname,
        request.nextUrl.search,
        request.method
      );
      if (redirect) return NextResponse.redirect(redirect, 302);
    }
    return null;
  }
  if (RESERVED_SUBDOMAINS.has(subdomain)) return null;
  if (
    !isLocalhost(hostname) &&
    !pathname.startsWith('/api') &&
    !matchesMainAppRoute(pathname)
  ) {
    const redirect = await resolveRetiredSlugRedirect(
      subdomain,
      pathname,
      request.nextUrl.search,
      request.method
    );
    if (redirect) return NextResponse.redirect(redirect, 302);
  }
  if (pathname === '/favicon.ico')
    return buildStorefrontFaviconRewriteResponse({
      request,
      pathname,
      userAgent,
      hostname,
      routeIdentifier: subdomain,
      merchantSlug: subdomain,
    });
  if (matchesMainAppRoute(pathname))
    return NextResponse.redirect(new URL(pathname, `https://${ROOT_DOMAIN}`));
  const isExplicitMarkdown = isExplicitMarkdownRequest(request, pathname);
  const isNegotiablePath = isStorefrontMarkdownNegotiablePath(
    pathname,
    request.nextUrl.searchParams
  );
  if (isExplicitMarkdown && !isNegotiablePath) {
    return buildNegotiatedMarkdownNotFoundResponse(
      request,
      pathname,
      hostname,
      userAgent
    );
  }
  // Edge storefront Workers serve stateless read-only GET/HEAD routes; state-changing
  // mutations (POST/PUT/PATCH/DELETE) intentionally stay on `<slug>.usebaci.com` by design.
  if (
    !isLocalhost(hostname) &&
    !pathname.startsWith('/api') &&
    !isTrustedPlatformCommercePath(pathname) &&
    (request.method === 'GET' || request.method === 'HEAD')
  ) {
    const edgeRouting = await getEdgeStorefrontRoutingForSlug(subdomain);
    const effectiveDomain = edgeRouting.rpcBypassed
      ? await getCustomDomainForSlug(subdomain)
      : edgeRouting.customDomain;
    const terms = buildLegacyTermsAliasRedirectResponse(
      request,
      pathname,
      effectiveDomain ?? undefined
    );
    if (terms) return terms;
    const edgeOrDomainRedirect = buildReversibleEdgeStorefrontRedirect({
      request,
      subdomain,
      pathname,
      customDomain: effectiveDomain,
      edgeEnabled: edgeRouting.edgeEnabled,
      edgeSwitchedAt: edgeRouting.edgeSwitchedAt,
      lookupFailed: edgeRouting.lookupFailed,
      forceTemporaryRedirect: edgeRouting.forceTemporaryRedirect,
      isMachineOrSitemapPath:
        isPublicMachineReadablePath(pathname) ||
        pathname === STOREFRONT_ROOT_SITEMAP_PATH,
    });
    if (edgeOrDomainRedirect) return edgeOrDomainRedirect;
  } else {
    const terms = buildLegacyTermsAliasRedirectResponse(request, pathname);
    if (terms) return terms;
  }
  if (pathname.startsWith('/api'))
    return buildSubdomainApiResponse(request, subdomain, hostname, userAgent);
  if (isPublicMachineReadablePath(pathname))
    return buildMerchantFeedPassThroughResponse({
      request,
      pathname,
      userAgent,
      hostname,
      merchantSlug: subdomain,
    });
  if (pathname === STOREFRONT_ROOT_SITEMAP_PATH)
    return buildStorefrontRootSitemapRewriteResponse({
      request,
      pathname,
      userAgent,
      hostname,
      routeIdentifier: subdomain,
      merchantSlug: subdomain,
    });
  if (
    isExplicitMarkdown ||
    (isMarkdownNegotiableRequest(request, pathname) && isNegotiablePath)
  ) {
    const headers = buildProxyRequestHeaders(request);
    headers.set('x-merchant-slug', subdomain);
    return buildLlmMarkdownRewriteResponse({
      request,
      targetPathname: toLlmApiPath(pathname, subdomain),
      headers,
      pathname,
      hostname,
      userAgent,
    });
  }
  const preflight = await runStorefrontPreflight({
    request,
    pathname,
    hostname,
    userAgent,
    merchantIdentifier: subdomain,
  });
  if (preflight) return preflight;
  const normalizedHostname = normalizeHostname(hostname);
  const url = request.nextUrl.clone();
  url.pathname = `/${normalizedHostname}${pathname}`;
  if (
    shouldPartitionStorefrontMetadataCache(
      pathname,
      hostname,
      getRouteType(pathname)
    )
  )
    setStorefrontMetadataCacheBucketSearchParam(url, request);
  const headers = buildProxyRequestHeaders(request);
  headers.set('x-merchant-slug', subdomain);
  return decorate(
    NextResponse.rewrite(url, { request: { headers } }),
    request,
    pathname,
    hostname,
    userAgent
  );
}

export async function runSubdomainRouting(
  request: NextRequest,
  pathname: string,
  hostname: string,
  userAgent: string,
  subdomain: string | null
): Promise<NextResponse | null> {
  const response = await runSubdomainRoutingInternal(
    request,
    pathname,
    hostname,
    userAgent,
    subdomain
  );
  return response
    ? applyOwnedOxygenDocumentPolicy(
        response,
        request,
        pathname,
        hostname,
        userAgent,
        subdomain
      )
    : null;
}
