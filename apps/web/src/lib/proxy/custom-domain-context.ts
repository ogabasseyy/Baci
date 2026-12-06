import type { NextRequest } from 'next/server';
import { storefrontRouteSegments } from '@/config/storefront-route-segments';
import { getSlugForCustomDomain } from '@/lib/domain-cache-simple';
import { isValidCustomDomain, normalizeHostname } from '@/lib/proxy/host';
import { annotateMerchantTrace } from '@/lib/proxy/merchant-tracing';
import { getRouteType, isBrilStashFeedPath } from '@/lib/proxy/routing-policy';
import { isRecentlyConfirmedDomainSlug } from '@/lib/reverse-domain-cache';
import { getCurrentSlugForAlias } from '@/lib/slug-alias-cache';
import { isStorefrontDocumentNavigation } from '@/lib/storefront-document-navigation';
import { getStorefrontPdpFirstSegmentGate } from '@/lib/storefront-pdp-first-segment-gate';

export interface CustomDomainContext {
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
  const isShoppingDocument =
    isStorefrontDocumentNavigation(request.method, request.headers) &&
    getRouteType(request.nextUrl.pathname) === 'storefront' &&
    (domainPathSegments.length === 0 ||
      (domainPathSegments.length === 2 &&
        !getStorefrontPdpFirstSegmentGate(
          domainPathSegments,
          storefrontRouteSegments.NON_CACHEABLE_STOREFRONT_FIRST_SEGMENTS
        ).isNonPdpFirstSegment));
  let domainMerchantSlug = await getSlugForCustomDomain(domain);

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
    domainMerchantSlug,
    normalizedRequestHost,
    requestHostHadWww: normalizedRequestHost.startsWith('www.'),
  };
}
