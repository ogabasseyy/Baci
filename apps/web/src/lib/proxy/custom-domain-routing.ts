import { type NextRequest, NextResponse } from 'next/server';
import { getSlugForCustomDomain } from '@/lib/domain-cache-simple';
import {
  runCustomDomainAliasRouting,
  runCustomDomainCurrentSlugCanonicalization,
} from '@/lib/proxy/custom-domain-alias-routing';
import { runCustomDomainApiRouting } from '@/lib/proxy/custom-domain-api-routing';
import type { CustomDomainContext } from '@/lib/proxy/custom-domain-context';
import { isLocalhost } from '@/lib/proxy/host';
import {
  buildLlmMarkdownRewriteResponse,
  buildMerchantFeedPassThroughResponse,
  buildStorefrontFaviconRewriteResponse,
  buildStorefrontRootSitemapRewriteResponse,
  INDEXNOW_KEY_PATH,
  STOREFRONT_ROOT_SITEMAP_PATH,
  toLlmApiPath,
} from '@/lib/proxy/machine-responses';
import {
  buildNegotiatedMarkdownNotFoundResponse,
  isExplicitMarkdownRequest,
  isMarkdownNegotiableRequest,
  isStorefrontMarkdownNegotiablePath,
} from '@/lib/proxy/markdown-negotiation';
import {
  buildProxyRequestHeaders,
  setStorefrontMetadataCacheBucketSearchParam,
} from '@/lib/proxy/request-headers';
import { applySecurityHeaders } from '@/lib/proxy/response-headers';
import { INSURANCE_SDK_CLAIM_BRIDGE_PATH } from '@/lib/proxy/routing-constants';
import {
  getRouteType,
  isPublicMachineReadablePath,
  shouldPartitionStorefrontMetadataCache,
} from '@/lib/proxy/routing-policy';
import { runStorefrontPreflight } from '@/lib/proxy/storefront-preflight';
import { buildLegacyTermsAliasRedirectResponse } from '@/lib/proxy/terms-redirects';
import { applyOwnedOxygenDocumentPolicy } from './oxygen-owned-document';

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

function customHeaders(
  request: NextRequest,
  context: CustomDomainContext
): Headers {
  const headers = buildProxyRequestHeaders(request);
  headers.set('x-custom-domain', context.domain);
  headers.set('x-merchant-domain', context.domain);
  return headers;
}

/** Owns every validated custom-domain request, preserving the former branch order. */
async function runCustomDomainRoutingInternal(
  request: NextRequest,
  pathname: string,
  hostname: string,
  userAgent: string,
  context: CustomDomainContext
): Promise<NextResponse> {
  const {
    domain,
    domainMerchantSlug,
    normalizedRequestHost,
    requestHostHadWww,
  } = context;
  if (pathname === '/favicon.ico')
    return buildStorefrontFaviconRewriteResponse({
      request,
      pathname,
      userAgent,
      hostname,
      routeIdentifier: domainMerchantSlug ?? domain,
      customDomain: domain,
      merchantSlug: domainMerchantSlug,
    });
  if (pathname === INDEXNOW_KEY_PATH && domainMerchantSlug) {
    const headers = customHeaders(request, context);
    headers.set('x-merchant-slug', domainMerchantSlug);
    return NextResponse.next({ request: { headers } });
  }
  if (pathname === STOREFRONT_ROOT_SITEMAP_PATH)
    return buildStorefrontRootSitemapRewriteResponse({
      request,
      pathname,
      userAgent,
      hostname,
      routeIdentifier: domainMerchantSlug ?? domain,
      customDomain: domain,
      merchantSlug: domainMerchantSlug,
    });
  if (isPublicMachineReadablePath(pathname))
    return buildMerchantFeedPassThroughResponse({
      request,
      pathname,
      userAgent,
      hostname,
      customDomain: domain,
      merchantSlug: domainMerchantSlug,
    });
  const terms = buildLegacyTermsAliasRedirectResponse(request, pathname);
  if (terms) return terms;
  const currentSlugResponse = runCustomDomainCurrentSlugCanonicalization(
    request,
    pathname,
    context
  );
  if (currentSlugResponse) return currentSlugResponse;
  const apiResponse = await runCustomDomainApiRouting(
    request,
    pathname,
    hostname,
    userAgent,
    context
  );
  if (apiResponse) return apiResponse;
  if (pathname === '/auth/confirm' || pathname.startsWith('/auth/confirm/')) {
    const confirmedSlug =
      domainMerchantSlug ??
      (requestHostHadWww
        ? await getSlugForCustomDomain(normalizedRequestHost)
        : null);
    if (confirmedSlug)
      return decorate(
        NextResponse.next({
          request: { headers: customHeaders(request, context) },
        }),
        request,
        pathname,
        hostname,
        userAgent
      );
  }
  if (pathname === INSURANCE_SDK_CLAIM_BRIDGE_PATH)
    return decorate(
      NextResponse.next({
        request: { headers: customHeaders(request, context) },
      }),
      request,
      pathname,
      hostname,
      userAgent
    );
  if (pathname === `/${domain}` || pathname.startsWith(`/${domain}/`))
    return decorate(
      NextResponse.next({
        request: { headers: customHeaders(request, context) },
      }),
      request,
      pathname,
      hostname,
      userAgent
    );
  if (pathname.startsWith('/sitemap/') || pathname === '/blog/sitemap.xml') {
    const url = request.nextUrl.clone();
    url.pathname = `/${domainMerchantSlug ?? domain}${pathname}`;
    const headers = customHeaders(request, context);
    if (domainMerchantSlug) headers.set('x-merchant-slug', domainMerchantSlug);
    return decorate(
      NextResponse.rewrite(url, { request: { headers } }),
      request,
      pathname,
      hostname,
      userAgent
    );
  }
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
  const negotiatesMarkdown =
    isMarkdownNegotiableRequest(request, pathname) && isNegotiablePath;
  if (isExplicitMarkdown || negotiatesMarkdown) {
    const aliasResponse = await runCustomDomainAliasRouting(
      request,
      pathname,
      context
    );
    if (aliasResponse) return aliasResponse;

    const headers = customHeaders(request, context);
    if (domainMerchantSlug) {
      headers.set('x-merchant-slug', domainMerchantSlug);
    }
    return buildLlmMarkdownRewriteResponse({
      request,
      targetPathname: toLlmApiPath(pathname, domainMerchantSlug ?? domain),
      headers,
      pathname,
      hostname,
      userAgent,
    });
  }
  let pdpConfirmedLive = false;
  const preflight = await runStorefrontPreflight({
    request,
    pathname,
    hostname,
    userAgent,
    merchantIdentifier: domainMerchantSlug ?? domain,
    pendingCanonical: context.pendingCanonical,
    onPdpConfirmedLive: () => {
      pdpConfirmedLive = true;
    },
  });
  if (preflight) {
    const aliasResponse = await runCustomDomainAliasRouting(
      request,
      pathname,
      context
    );
    if (aliasResponse) return aliasResponse;
    return preflight;
  }

  // Only skip retired-alias lookup when preflight positively confirmed a live
  // 2-segment PDP; unchecked paths (e.g. /old-shop/cart) and fail-open null
  // outcomes still run alias routing.
  if (!pdpConfirmedLive) {
    const aliasResponse = await runCustomDomainAliasRouting(
      request,
      pathname,
      context
    );
    if (aliasResponse) return aliasResponse;
  }
  const url = request.nextUrl.clone();
  url.pathname = `/${domain}${pathname}`;
  if (
    shouldPartitionStorefrontMetadataCache(
      pathname,
      hostname,
      getRouteType(pathname)
    )
  )
    setStorefrontMetadataCacheBucketSearchParam(url, request);
  return decorate(
    NextResponse.rewrite(url, {
      request: { headers: customHeaders(request, context) },
    }),
    request,
    pathname,
    hostname,
    userAgent
  );
}

export async function runCustomDomainRouting(
  request: NextRequest,
  pathname: string,
  hostname: string,
  userAgent: string,
  context: CustomDomainContext
): Promise<NextResponse> {
  const response = await runCustomDomainRoutingInternal(
    request,
    pathname,
    hostname,
    userAgent,
    context
  );
  return applyOwnedOxygenDocumentPolicy(
    response,
    request,
    pathname,
    hostname,
    userAgent,
    context.domainMerchantSlug
  );
}
