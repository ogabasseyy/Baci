import { hasStaticOgabasseyPdpCdnPreconnect } from '@/app/(storefront)/ogabassey/ogabassey-pdp-edge-link-header';
import { preloadOgabasseyPdpProductResources } from '@/app/(storefront)/ogabassey/ogabassey-pdp-product-resource-hints';
import { sanitizeLookupLogValue } from '@/lib/cached-data';
import { getDirectProductPreloadKey } from './direct-product-preload-key';

/**
 * Emits the PDP page image preload when not already emitted by the early
 * custom-domain race, omitting runtime CDN preconnect only when covered by
 * `next.config.ts`.
 */
export function preloadOgabasseyPdpPageImage({
  preloadedProductResourceKey,
  productImage,
  productId,
  productSlug,
  slug,
}: {
  preloadedProductResourceKey: string | null;
  productImage: string | null;
  productId?: string;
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
      ...(productId ? { productId } : {}),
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
