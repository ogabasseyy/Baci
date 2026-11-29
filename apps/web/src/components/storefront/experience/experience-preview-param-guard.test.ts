import { describe, expect, it } from 'vitest';
import { areMatchedProductParamsCompatible } from './experience-preview-param-guard';

describe('experience-preview-param-guard', () => {
  const candidate = {
    id: 'prod-16',
    slug: 'iphone-16',
    name: 'iPhone 16',
    price: 1500000,
    currency: 'NGN',
    image: null,
    canonicalPath: '/smartphones/iphone-16',
    variants: [{ id: 'var-128', label: '128GB', available: true }],
  };

  it('accepts compatible category and slug params while rejecting slug-as-productId or unverified strict qualifiers', () => {
    expect(
      areMatchedProductParamsCompatible(
        { category: 'smartphones', slug: 'iphone-16' },
        candidate
      )
    ).toBe(true);
    expect(
      areMatchedProductParamsCompatible(
        { category: 'smartphones', productId: 'prod-16' },
        candidate
      )
    ).toBe(true);
    expect(
      areMatchedProductParamsCompatible(
        { category: 'smartphones', productId: 'iphone-16' },
        candidate
      )
    ).toBe(false);
    expect(
      areMatchedProductParamsCompatible(
        { categoryId: 'smartphones', slug: 'iphone-16' },
        candidate
      )
    ).toBe(false);
    expect(
      areMatchedProductParamsCompatible(
        { brand: 'smartphones', slug: 'iphone-16' },
        candidate
      )
    ).toBe(false);
  });
});
