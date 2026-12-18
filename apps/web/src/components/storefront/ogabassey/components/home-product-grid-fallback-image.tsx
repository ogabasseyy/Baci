import { getOgabasseyImageFormatProps } from '@/lib/ogabassey-image-format-sources';
import {
  HOME_PRODUCT_GRID_CARD_IMAGE_HEIGHT,
  HOME_PRODUCT_GRID_CARD_IMAGE_SIZES,
  HOME_PRODUCT_GRID_CARD_IMAGE_WIDTH,
  HOME_PRODUCT_GRID_CARD_MAX_SRCSET_WIDTH,
  HOME_PRODUCT_GRID_CARD_MIN_SRCSET_WIDTH,
} from './product-grid-image-sizes';

/**
 * Server-rendered twin of the interactive card's image: the same
 * `getImageProps` inputs (src, explicit square dimensions, capped [128..640]
 * srcSet bounds, shared sizes ladder, lazy, low priority) through the same
 * per-format helper, emitting the same `<img>` URL the card's JPEG tier uses —
 * so the below-fold product image is already cached when the gate swaps.
 *
 * Deliberately a plain `<img>` with NO AVIF `<source>` tier and zero JS
 * (no 'use client'): an AVIF tier would need recovery for failed
 * transforms, and no client recovery can cover failures that fire before
 * hydration — or no-JS readers at all, for whom this SSR fallback is the
 * entire product image. A failed AVIF source would leave those cards
 * permanently broken; the JPEG `<img>` always renders. After the swap the
 * grid keeps this JPEG tier for the fallback-rendered slice (no
 * format-changing refetch); load-more cards mount fresh with the AVIF
 * tier and client recovery.
 */
export function HomeProductGridFallbackImage({
  alt,
  src,
}: {
  alt: string;
  src: string;
}) {
  const { imgProps } = getOgabasseyImageFormatProps({
    alt,
    fetchPriority: 'low',
    height: HOME_PRODUCT_GRID_CARD_IMAGE_HEIGHT,
    loading: 'lazy',
    maxSrcSetWidth: HOME_PRODUCT_GRID_CARD_MAX_SRCSET_WIDTH,
    minSrcSetWidth: HOME_PRODUCT_GRID_CARD_MIN_SRCSET_WIDTH,
    sizes: HOME_PRODUCT_GRID_CARD_IMAGE_SIZES,
    src,
    width: HOME_PRODUCT_GRID_CARD_IMAGE_WIDTH,
  });

  // biome-ignore lint/performance/noImgElement: intentional — props come
  // from getImageProps so this stays next/image-equivalent, matching
  // CdnFormatImage's JPEG tier.
  return (
    <img
      {...imgProps}
      alt={alt}
      className="ogabassey-home-product-card__image"
      decoding="async"
      loading="lazy"
    />
  );
}
