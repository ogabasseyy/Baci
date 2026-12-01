import { describe, expect, it } from 'vitest';
import {
  CATEGORY_CAROUSEL_IMAGE_HEIGHT,
  CATEGORY_CAROUSEL_IMAGE_SIZES,
  CATEGORY_CAROUSEL_IMAGE_WIDTH,
  CATEGORY_CAROUSEL_MAX_SRCSET_WIDTH,
  HOME_PRODUCT_GRID_CARD_IMAGE_SIZES,
  STOREFRONT_PRODUCT_CARD_IMAGE_DIMENSION,
  STOREFRONT_PRODUCT_CARD_MAX_SRCSET_WIDTH,
} from './product-grid-image-sizes';

describe('product-grid-image-sizes', () => {
  it('exposes a mobile-first sizes ladder for home product cards', () => {
    // Shared by the static fallback, the interactive card, and the parity
    // suite: a single source so all three resolve byte-identical candidates.
    expect(HOME_PRODUCT_GRID_CARD_IMAGE_SIZES).toContain('40vw');
    expect(HOME_PRODUCT_GRID_CARD_IMAGE_SIZES).toContain('20vw');
  });

  it('caps category product card srcSet widths to <= 750w and keeps high-DPR carousel widths up to 1920w', () => {
    expect(STOREFRONT_PRODUCT_CARD_IMAGE_DIMENSION).toBe(280);
    expect(STOREFRONT_PRODUCT_CARD_MAX_SRCSET_WIDTH).toBeLessThanOrEqual(750);
    expect(CATEGORY_CAROUSEL_IMAGE_SIZES).toBe(
      '(min-width: 1400px) 560px, 40vw'
    );
    expect(CATEGORY_CAROUSEL_IMAGE_WIDTH).toBe(560);
    expect(CATEGORY_CAROUSEL_IMAGE_HEIGHT).toBe(256);
    expect(CATEGORY_CAROUSEL_MAX_SRCSET_WIDTH).toBe(1920);
    expect(CATEGORY_CAROUSEL_MAX_SRCSET_WIDTH).toBeGreaterThanOrEqual(
      CATEGORY_CAROUSEL_IMAGE_WIDTH * 3
    );
  });
});
