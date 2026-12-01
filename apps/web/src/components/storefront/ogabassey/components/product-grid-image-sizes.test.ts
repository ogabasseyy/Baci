import { describe, expect, it } from 'vitest';
import {
  HOME_PRODUCT_GRID_CARD_IMAGE_HEIGHT,
  HOME_PRODUCT_GRID_CARD_IMAGE_SIZES,
  HOME_PRODUCT_GRID_CARD_IMAGE_WIDTH,
  HOME_PRODUCT_GRID_CARD_MAX_SRCSET_WIDTH,
  HOME_PRODUCT_GRID_CARD_MIN_SRCSET_WIDTH,
} from './product-grid-image-sizes';

describe('product-grid-image-sizes', () => {
  it('exposes a mobile-first sizes ladder and [128..640] square dimension bounds for home product cards', () => {
    // Shared by the static fallback, the interactive card, and the parity
    // suite: a single source so all three resolve byte-identical candidates.
    expect(HOME_PRODUCT_GRID_CARD_IMAGE_SIZES).toContain('40vw');
    expect(HOME_PRODUCT_GRID_CARD_IMAGE_SIZES).toContain('20vw');
    expect(HOME_PRODUCT_GRID_CARD_IMAGE_WIDTH).toBe(640);
    expect(HOME_PRODUCT_GRID_CARD_IMAGE_HEIGHT).toBe(640);
    expect(HOME_PRODUCT_GRID_CARD_MIN_SRCSET_WIDTH).toBe(128);
    expect(HOME_PRODUCT_GRID_CARD_MAX_SRCSET_WIDTH).toBe(640);
  });
});
