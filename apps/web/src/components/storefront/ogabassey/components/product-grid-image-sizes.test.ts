import { describe, expect, it } from 'vitest';
import {
  CATEGORY_CAROUSEL_IMAGE_HEIGHT,
  CATEGORY_CAROUSEL_IMAGE_SIZES,
  CATEGORY_CAROUSEL_IMAGE_WIDTH,
  CATEGORY_CAROUSEL_MAX_SRCSET_WIDTH,
  HOME_PRODUCT_GRID_CARD_IMAGE_HEIGHT,
  HOME_PRODUCT_GRID_CARD_IMAGE_SIZES,
  HOME_PRODUCT_GRID_CARD_IMAGE_WIDTH,
  HOME_PRODUCT_GRID_CARD_MAX_SRCSET_WIDTH,
  HOME_PRODUCT_GRID_CARD_MIN_SRCSET_WIDTH,
  SEARCH_RESULTS_CARD_IMAGE_SIZES,
  STOREFRONT_PRODUCT_CARD_IMAGE_DIMENSION,
  STOREFRONT_PRODUCT_CARD_MAX_SRCSET_WIDTH,
} from './product-grid-image-sizes';

describe('product-grid-image-sizes', () => {
  it('exposes a mobile-first sizes ladder and [128..640] square dimension bounds for home product cards', () => {
    // Shared by the static fallback, the interactive card, and the parity
    // suite: a single source so all three resolve byte-identical candidates.
    expect(HOME_PRODUCT_GRID_CARD_IMAGE_SIZES).toBe(
      '(max-width: 480px) 32vw, (max-width: 768px) 33vw, (max-width: 1200px) 25vw, 20vw'
    );
    expect(HOME_PRODUCT_GRID_CARD_IMAGE_WIDTH).toBe(640);
    expect(HOME_PRODUCT_GRID_CARD_IMAGE_HEIGHT).toBe(640);
    expect(HOME_PRODUCT_GRID_CARD_MIN_SRCSET_WIDTH).toBe(128);
    expect(HOME_PRODUCT_GRID_CARD_MAX_SRCSET_WIDTH).toBe(640);
  });

  it('caps category product card srcSet widths to <= 750w and keeps high-DPR carousel widths up to 1920w', () => {
    expect(STOREFRONT_PRODUCT_CARD_IMAGE_DIMENSION).toBe(280);
    expect(STOREFRONT_PRODUCT_CARD_MAX_SRCSET_WIDTH).toBeLessThanOrEqual(750);
    expect(CATEGORY_CAROUSEL_IMAGE_SIZES).toBe(
      '(max-width: 480px) 32vw, (min-width: 1400px) 560px, 40vw'
    );
    expect(SEARCH_RESULTS_CARD_IMAGE_SIZES).toBe(
      '(max-width: 480px) 32vw, (max-width: 1023px) calc(50vw - 48px), (max-width: 1279px) calc((100vw - 344px) / 2), 344px'
    );
    expect(CATEGORY_CAROUSEL_IMAGE_WIDTH).toBe(560);
    expect(CATEGORY_CAROUSEL_IMAGE_HEIGHT).toBe(256);
    expect(CATEGORY_CAROUSEL_MAX_SRCSET_WIDTH).toBe(1920);
    expect(CATEGORY_CAROUSEL_MAX_SRCSET_WIDTH).toBeGreaterThanOrEqual(
      CATEGORY_CAROUSEL_IMAGE_WIDTH * 3
    );
    expect(SEARCH_RESULTS_CARD_IMAGE_SIZES).toContain('calc(50vw - 48px)');
  });
});
