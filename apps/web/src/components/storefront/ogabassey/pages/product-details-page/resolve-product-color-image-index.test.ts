import { describe, expect, it } from 'vitest';
import { resolveProductColorImageIndex } from './resolve-product-color-image-index';

describe('resolveProductColorImageIndex', () => {
  it('resolves mapped color images and falls back to positional index', () => {
    const productData = {
      colors: [
        { name: 'Black', value: '#000000' },
        { name: 'Silver', value: '#c0c0c0' },
      ],
      colorImages: { Black: ['https://cdn.example/black.avif'] },
      images: [
        'https://cdn.example/default.avif',
        'https://cdn.example/silver.avif',
        'https://cdn.example/black.avif',
      ],
    };

    expect(resolveProductColorImageIndex(productData, 0)).toBe(2);
    expect(resolveProductColorImageIndex(productData, 1)).toBe(1);
    expect(resolveProductColorImageIndex(productData, 5)).toBe(0);
  });
});
