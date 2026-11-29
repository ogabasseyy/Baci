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

  it('accepts compatible routes and prefixed canonical qualifiers while rejecting slug-as-productId or unprefixed category-slug confusion', () => {
    expect(
      areMatchedProductParamsCompatible(
        { category: 'smartphones', slug: 'iphone-16' },
        candidate,
        '/:category/:slug'
      )
    ).toBe(true);
    expect(
      areMatchedProductParamsCompatible(
        { category: 'smartphones', productId: 'prod-16' },
        candidate,
        '/:category/:productId'
      )
    ).toBe(true);
    expect(
      areMatchedProductParamsCompatible(
        { category: 'smartphones', productId: 'iphone-16' },
        candidate,
        '/:category/:productId'
      )
    ).toBe(false);
    expect(
      areMatchedProductParamsCompatible(
        { categoryId: 'smartphones', slug: 'iphone-16' },
        candidate,
        '/:categoryId/:slug'
      )
    ).toBe(false);
    expect(
      areMatchedProductParamsCompatible(
        { brand: 'smartphones', slug: 'iphone-16' },
        candidate,
        '/:brand/:slug'
      )
    ).toBe(false);
    expect(
      areMatchedProductParamsCompatible(
        { brand: 'Apple', condition: 'New', sku: 'OGB-IPH16-256' },
        {
          ...candidate,
          canonicalPath: '/brands/Apple/New/OGB-IPH16-256',
        },
        '/brands/:brand/:condition/:sku'
      )
    ).toBe(true);
  });
});
