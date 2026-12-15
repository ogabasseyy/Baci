import 'server-only';
import { preload } from 'react-dom';
import { cleanUsableImage } from '@/components/storefront/ogabassey/components/category-recent-carousel-images';
import {
  STOREFRONT_PRODUCT_CARD_IMAGE_DIMENSION,
  STOREFRONT_PRODUCT_CARD_MAX_SRCSET_WIDTH,
} from '@/components/storefront/ogabassey/components/product-grid-image-sizes';
import { rewriteOgabasseyTransformUrlFormat } from '@/lib/ogabassey-cdn-image-url';
import { getOgabasseyImageFormatProps } from '@/lib/ogabassey-image-format-sources';
import { PRODUCT_INDEX_CARD_IMAGE_SIZES } from './products/product-index-card';

export type ListingLeadImagePreloadTarget =
  | {
      src: string;
      sizes: string;
      width: number;
      height: number;
      maxSrcSetWidth?: number;
      fill?: false;
    }
  | {
      src: string;
      sizes: string;
      fill: true;
      maxSrcSetWidth?: number;
    };

/**
 * Emits a React 19 `<link rel="preload" as="image">` resource hint outside `<Suspense>`
 * using the exact same `getOgabasseyImageFormatProps` + `preload()` parameters as
 * `CdnFormatImage` so React deduplicates the early `<head>` hint with the inner image.
 */
export function emitListingLeadImagePreload(
  target: ListingLeadImagePreloadTarget | null | undefined
): void {
  const cleanSrc = cleanUsableImage(target?.src);
  if (!target || !cleanSrc) {
    return;
  }

  const { avifSource, imgProps } = getOgabasseyImageFormatProps({
    alt: '',
    ...target,
    src: cleanSrc,
  });

  const avifHref = avifSource
    ? rewriteOgabasseyTransformUrlFormat(imgProps.src, 'avif')
    : null;

  if (avifSource && avifHref) {
    preload(avifHref, {
      as: 'image',
      fetchPriority: 'high',
      imageSizes: avifSource.sizes,
      imageSrcSet: avifSource.srcSet,
      type: 'image/avif',
    });
    return;
  }

  preload(imgProps.src, {
    as: 'image',
    fetchPriority: 'high',
    imageSizes: imgProps.sizes,
    imageSrcSet: imgProps.srcSet,
  });
}

/**
 * Emits a `<head>` preload matching `ProductIndexCard`'s default responsive sizing
 * and bounded srcSet configuration.
 */
export function emitProductIndexLeadImagePreload(
  src: string | null | undefined
): void {
  const cleanSrc = cleanUsableImage(src);
  if (!cleanSrc) {
    return;
  }

  emitListingLeadImagePreload({
    src: cleanSrc,
    width: STOREFRONT_PRODUCT_CARD_IMAGE_DIMENSION,
    height: STOREFRONT_PRODUCT_CARD_IMAGE_DIMENSION,
    sizes: PRODUCT_INDEX_CARD_IMAGE_SIZES,
    maxSrcSetWidth: STOREFRONT_PRODUCT_CARD_MAX_SRCSET_WIDTH,
  });
}
