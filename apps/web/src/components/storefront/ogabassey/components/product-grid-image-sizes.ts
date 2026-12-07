/**
 * Responsive sizing ladder for the home product card image. The static
 * SSR fallback renders the same `sizes` through the same format helper as
 * HomeProductGridCard so the browser picks byte-identical JPEG candidates
 * before and after the gate swaps in the interactive card — one fetch,
 * shared cache key (the fallback is AVIF-free; swapped-in cards keep its
 * JPEG tier via matchFallbackImageTier). Change all consumers together.
 */
export const HOME_PRODUCT_GRID_CARD_IMAGE_SIZES =
  '(max-width: 480px) 40vw, (max-width: 768px) 33vw, (max-width: 1200px) 25vw, 20vw';
export const HOME_PRODUCT_GRID_CARD_IMAGE_WIDTH = 640;
export const HOME_PRODUCT_GRID_CARD_IMAGE_HEIGHT = 640;
export const HOME_PRODUCT_GRID_CARD_MIN_SRCSET_WIDTH = 128;
export const HOME_PRODUCT_GRID_CARD_MAX_SRCSET_WIDTH = 640;

/**
 * Responsive sizing ladder for category catalog and listing product cards.
 * Calibrated for a 2-column mobile grid (390px viewport width -> 32vw = ~125px * 3 DPR = ~375px)
 * to select the lightweight 384w candidate instead of the oversized 640w tier on 3x DPR devices.
 */
export const STOREFRONT_PRODUCT_CARD_IMAGE_SIZES =
  '(max-width: 480px) 32vw, (max-width: 768px) 33vw, (max-width: 1200px) 25vw, 280px';

/**
 * Intrinsic square dimensions and upper `srcSet` width cap for category
 * listing product cards (`280px` max desktop slot, `<= 750w` covering 3x DPR
 * without 828w–3840w HTML candidates).
 */
export const STOREFRONT_PRODUCT_CARD_IMAGE_DIMENSION = 280;
export const STOREFRONT_PRODUCT_CARD_MAX_SRCSET_WIDTH = 750;

/**
 * Calibrated for `SearchResultsGrid` (`grid-cols-2 xl:grid-cols-3`):
 * - `<= 480px`: 32vw matches `STOREFRONT_PRODUCT_CARD_IMAGE_SIZES` so high-DPR phones select `384w` instead of `640w`
 * - `481–1023px`: full-width 2-col grid (`calc(50vw - 24px)`)
 * - `1024–1279px` (`lg`): 2-col results beside the 256px desktop filter sidebar (`calc((100vw - 344px) / 2)`)
 * - `1280px+` (`xl`): 3-col results (~344px per column at 1400px max width)
 */
export const SEARCH_RESULTS_CARD_IMAGE_SIZES =
  '(max-width: 480px) 32vw, (max-width: 1023px) calc(50vw - 24px), (max-width: 1279px) calc((100vw - 344px) / 2), 344px';

/**
 * Responsive sizing, intrinsic dimensions (`col-span-2` of 5 up to 1400px
 * container width x `lg:h-64`), and upper `srcSet` width cap for the category
 * launch carousel product slide image (`1920w` preserves 2x/3x high-DPR
 * sharpness for the 560px desktop slot while still dropping 2048w–3840w).
 */
export const CATEGORY_CAROUSEL_IMAGE_SIZES = '(min-width: 1400px) 560px, 40vw';
export const CATEGORY_CAROUSEL_IMAGE_WIDTH = 560;
export const CATEGORY_CAROUSEL_IMAGE_HEIGHT = 256;
export const CATEGORY_CAROUSEL_MAX_SRCSET_WIDTH = 1920;

