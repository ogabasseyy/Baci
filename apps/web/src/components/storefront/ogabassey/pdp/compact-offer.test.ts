import { describe, expect, it } from 'vitest';
import { OGABASSEY_PDP_PRIMARY_IMAGE_SIZES } from '../config/product-media';
import { compactImageSizes, isCompactOffer } from './compact-offer';

const id = '967242c8-41aa-4657-8fbe-5d3c0bb6a88b';
const src =
  'https://cdn.ogabassey.com/core-assets/products/samsung-galaxy-s10-prism-white.png';
describe('compact product image sizes', () => {
  it('only reduces the verified hero for the matching product', () => {
    expect(isCompactOffer(id)).toBe(true);
    expect(compactImageSizes(id, src)).toContain('26svh');
    expect(compactImageSizes(id, src)).toContain('572px');
    expect(compactImageSizes(id, src)).toContain('120px');
    for (const [product, url] of [
      ['another', src],
      [id, `${src}-other`],
      [id, src.replace('cdn.ogabassey.com', 'another.example')],
      [id, '/photo.jpg'],
    ]) {
      expect(compactImageSizes(product, url)).toBe(
        OGABASSEY_PDP_PRIMARY_IMAGE_SIZES
      );
    }
  });
});
