import type { NextRequest } from 'next/server';
import { OGABASSEY_DOMAIN } from '@/config/ogabassey';
import { storefrontRouteSegments } from '@/config/storefront-route-segments';
import { getSlugForCustomDomain } from '@/lib/domain-cache-simple';
import { isValidCustomDomain, normalizeHostname } from '@/lib/proxy/host';
import {
  isExplicitMarkdownRequest,
  isMarkdownNegotiableRequest,
} from '@/lib/proxy/markdown-negotiation';
import { annotateMerchantTrace } from '@/lib/proxy/merchant-tracing';
import {
  isNonPdpStorefrontDocumentPath,
  resolveStorefrontPdpCanonicalRedirect,
  type StorefrontPdpCanonicalRedirectResolution,
} from '@/lib/proxy/pdp-preflight';
import {
  getRouteType,
  isBrilStashFeedPath,
  isNonHtmlStorefrontDocumentPath,
} from '@/lib/proxy/routing-policy';
import { isRecentlyConfirmedDomainSlug } from '@/lib/reverse-domain-cache';
import { getCurrentSlugForAlias } from '@/lib/slug-alias-cache';
import { isStorefrontDocumentNavigation } from '@/lib/storefront-document-navigation';
import { getStorefrontPdpFirstSegmentGate } from '@/lib/storefront-pdp-first-segment-gate';

const OGABASSEY_MERCHANT_SLUG = 'ogabassey';

export interface CustomDomainContext {
  pendingCanonical?: Promise<
    StorefrontPdpCanonicalRedirectResolution | undefined
  >;
  domain: string;
  domainPathSegments: string[];
  domainMerchantSlug: string | null;
  normalizedRequestHost: string;
  requestHostHadWww: boolean;
}

export async function resolveCustomDomainContext(
  request: NextRequest,
  hostname: string
): Promise<CustomDomainContext | null> {
  if (
    isBrilStashFeedPath(request.nextUrl.pathname) ||
    !isValidCustomDomain(hostname)
  ) {
    return null;
  }

  const normalizedRequestHost = normalizeHostname(hostname);
  const domain = normalizedRequestHost.replace(/^www\./, '');
  const domainPathSegments = request.nextUrl.pathname
    .split('/')
    .filter(Boolean);
  const pathname = request.nextUrl.pathname;
  const productRoute =
    domainPathSegments.length === 2
      ? getStorefrontPdpFirstSegmentGate(
          domainPathSegments,
          storefrontRouteSegments.NON_CACHEABLE_STOREFRONT_FIRST_SEGMENTS
        )
      : null;
  const isNonHtmlOrAppPath = productRoute
    ? isNonPdpStorefrontDocumentPath(pathname, productRoute.firstSegment)
    : isNonHtmlStorefrontDocumentPath(pathname);
  const isShoppingDocument =
    !isNonHtmlOrAppPath &&
    isStorefrontDocumentNavigation(request.method, request.headers) &&
    getRouteType(pathname) === 'storefront' &&
    (domainPathSegments.length === 0 ||
      (productRoute !== null && !productRoute.isNonPdpFirstSegment));
  const mapping = getSlugForCustomDomain(domain);
  // Overlap the existing canonical read for any category, including the
  // /products fallback. Leave merchant prefixes and dedicated routes alone.
  // The canonical resolver also excludes reserved slugs and comparison hubs.
  const pendingCanonical =
    isShoppingDocument &&
    normalizedRequestHost === OGABASSEY_DOMAIN &&
    productRoute &&
    productRoute.firstSegment !== OGABASSEY_MERCHANT_SLUG &&
    productRoute.firstSegment !== domain &&
    (productRoute.isProductsFallbackPdp ||
      !storefrontRouteSegments.STOREFRONT_ROUTE_FIRST_SEGMENTS.has(
        productRoute.firstSegment
      )) &&
    !isExplicitMarkdownRequest(request, pathname) &&
    !isMarkdownNegotiableRequest(request, pathname)
      ? resolveStorefrontPdpCanonicalRedirect(
          request,
          pathname,
          hostname,
          OGABASSEY_MERCHANT_SLUG
        ).catch(() => undefined)
      : undefined;
  let domainMerchantSlug = await mapping;

  // The reverse-domain cache can briefly return a retired slug after a rename.
  // Follow the authoritative alias to retain a routable storefront destination.
  if (
    domainMerchantSlug &&
    !(
      isShoppingDocument &&
      isRecentlyConfirmedDomainSlug(domain, domainMerchantSlug)
    )
  ) {
    const currentForDomainSlug =
      await getCurrentSlugForAlias(domainMerchantSlug);
    if (currentForDomainSlug && currentForDomainSlug !== domainMerchantSlug) {
      domainMerchantSlug = currentForDomainSlug;
    }
  }
  if (domainMerchantSlug) {
    annotateMerchantTrace(domainMerchantSlug, domain);
  }

  return {
    domain,
    domainPathSegments,
    ...(pendingCanonical && domainMerchantSlug === OGABASSEY_MERCHANT_SLUG
      ? { pendingCanonical }
      : {}),
    domainMerchantSlug,
    normalizedRequestHost,
    requestHostHadWww: normalizedRequestHost.startsWith('www.'),
  };
}
