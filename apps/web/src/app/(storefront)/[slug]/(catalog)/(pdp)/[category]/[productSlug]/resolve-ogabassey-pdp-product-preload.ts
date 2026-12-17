import { hasStaticOgabasseyPdpCdnPreconnect } from '@/app/(storefront)/ogabassey/ogabassey-pdp-edge-link-header';
import { preloadOgabasseyPdpProductResources } from '@/app/(storefront)/ogabassey/ogabassey-pdp-product-resource-hints';
import { OGABASSEY_DOMAIN } from '@/config/ogabassey';
import { sanitizeLookupLogValue } from '@/lib/cached-data';
import { getCachedProductRoutePrimaryImage } from './category-product-lcp-projection';
import type { CategoryProductRouteControl } from './category-product-route-control';
import { getDirectProductPreloadKey } from './direct-product-preload-key';
import type { StartedKnownOgaBasseyPdpProductPreload } from './start-ogabassey-pdp-product-preload';

/**
 * Races the early custom-domain LCP hint against route control and emits the
 * responsive product image preload as soon as the hint wins.
 */
export async function resolveKnownOgaBasseyPdpProductPreload(
  preload: StartedKnownOgaBasseyPdpProductPreload,
  routeControlPromise: Promise<CategoryProductRouteControl | null>
): Promise<string | null> {
  const { isKnownOgaBasseyCustomDomain, knownOgaBasseyImageLcpHintPromise } =
    preload;

  if (!knownOgaBasseyImageLcpHintPromise || !isKnownOgaBasseyCustomDomain) {
    return null;
  }

  const earlyPreloadResult = await Promise.race([
    knownOgaBasseyImageLcpHintPromise
      .then((cachedProduct) => ({
        cachedProduct,
        kind: 'lcp-hint' as const,
        primaryImage: getCachedProductRoutePrimaryImage(cachedProduct),
      }))
      .catch(() => ({
        cachedProduct: null,
        kind: 'lcp-hint' as const,
        primaryImage: null,
      })),
    routeControlPromise.then(
      () => ({ kind: 'route-ready' as const }),
      () => ({ kind: 'route-ready' as const })
    ),
  ]);

  if (
    earlyPreloadResult.kind === 'lcp-hint' &&
    earlyPreloadResult.primaryImage &&
    earlyPreloadResult.cachedProduct
  ) {
    try {
      const omitCdnPreconnect = hasStaticOgabasseyPdpCdnPreconnect({
        slug: OGABASSEY_DOMAIN,
        productSlug: preload.productSlug,
      });
      preloadOgabasseyPdpProductResources({
        src: earlyPreloadResult.primaryImage,
        productId: earlyPreloadResult.cachedProduct.id,
        ...(omitCdnPreconnect ? { omitCdnPreconnect: true } : {}),
      });
      return getDirectProductPreloadKey(earlyPreloadResult.primaryImage);
    } catch (error) {
      console.warn(
        'Unable to preload OgaBassey PDP resources early:',
        sanitizeLookupLogValue(preload.productSlug),
        error
      );
    }
  }

  return null;
}
