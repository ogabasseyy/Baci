import { hasStaticOgabasseyPdpCdnPreconnect } from '@/app/(storefront)/ogabassey/ogabassey-pdp-edge-link-header';
import { preloadOgabasseyPdpProductResources } from '@/app/(storefront)/ogabassey/ogabassey-pdp-product-resource-hints';
import { OGABASSEY_DOMAIN } from '@/config/ogabassey';
import {
  type CachedProductLcpHint,
  getCachedProductLcpHint,
  sanitizeLookupLogValue,
} from '@/lib/cached-data';
import { getKnownOgaBasseyMerchantId } from '@/lib/ogabassey-route-identity';
import { evaluateStorefrontSlugSafety } from '@/lib/storefront-slug-safety';
import { getCachedProductRoutePrimaryImage } from './category-product-lcp-projection';
import type { CategoryProductRouteControl } from './category-product-route-control';

export interface StartedKnownOgaBasseyPdpProductPreload {
  isKnownOgaBasseyCustomDomain: boolean;
  knownOgaBasseyImageLcpHintPromise: Promise<CachedProductLcpHint | null> | null;
  productSlug: string;
}

export function getDirectProductPreloadKey(src: string): string {
  return `direct:${src}`;
}

/**
 * Starts the variant-aware LCP hint lookup early on known OgaBassey custom-domain
 * PDP routes while preserving bounded-key slug safety before route control resolves.
 */
export function startKnownOgaBasseyPdpProductPreload(
  storeSlug: string,
  productSlug: string
): StartedKnownOgaBasseyPdpProductPreload {
  const knownOgaBasseyMerchantId = getKnownOgaBasseyMerchantId(storeSlug);
  const isKnownOgaBasseyCustomDomain =
    storeSlug.trim().toLowerCase() === OGABASSEY_DOMAIN.toLowerCase();
  // The prewarm runs before route control, so it needs its own unsafe-slug
  // gate to keep unbounded bot keys out of the `'use cache'` pipeline.
  const knownOgaBasseyImageLcpHintPromise =
    knownOgaBasseyMerchantId &&
    isKnownOgaBasseyCustomDomain &&
    evaluateStorefrontSlugSafety(productSlug).safe
      ? getCachedProductLcpHint(knownOgaBasseyMerchantId, productSlug, {
          includeVariants: isKnownOgaBasseyCustomDomain,
        })
      : null;

  if (knownOgaBasseyImageLcpHintPromise) {
    void knownOgaBasseyImageLcpHintPromise.catch((error) => {
      console.warn(
        'Unable to prewarm OgaBassey PDP LCP hint:',
        sanitizeLookupLogValue(productSlug),
        error
      );
    });
  }

  return {
    isKnownOgaBasseyCustomDomain,
    knownOgaBasseyImageLcpHintPromise,
    productSlug,
  };
}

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

/**
 * Emits the PDP page image preload when not already emitted by the early
 * custom-domain race, omitting runtime CDN preconnect only when covered by
 * `next.config.ts`.
 */
export function preloadOgabasseyPdpPageImage({
  preloadedProductResourceKey,
  productImage,
  productSlug,
  slug,
}: {
  preloadedProductResourceKey: string | null;
  productImage: string | null;
  productSlug: string;
  slug: string;
}): void {
  const pagePreloadResourceKey =
    productImage !== null ? getDirectProductPreloadKey(productImage) : null;
  const shouldPreloadProductImage =
    pagePreloadResourceKey !== null &&
    pagePreloadResourceKey !== preloadedProductResourceKey;

  if (!shouldPreloadProductImage || !productImage) {
    return;
  }

  const hasEdgeCdnPreconnect = hasStaticOgabasseyPdpCdnPreconnect({
    slug,
    productSlug,
  });

  try {
    preloadOgabasseyPdpProductResources({
      src: productImage,
      ...(hasEdgeCdnPreconnect ? { omitCdnPreconnect: true } : {}),
    });
  } catch (error) {
    console.warn(
      'Unable to preload OgaBassey PDP resources early:',
      sanitizeLookupLogValue(productSlug),
      error
    );
  }
}
