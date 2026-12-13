import { describe, expect, it } from 'vitest';
import { buildProductCanonicalUrl } from './storefront-product-canonical-url';

describe('buildProductCanonicalUrl', () => {
  it('falls back to /products/{slug} for uncategorized products', () => {
    expect(
      buildProductCanonicalUrl('https://ogabassey.com', {
        id: 'p-uncat',
        name: 'Mystery Adapter',
        slug: 'mystery-adapter',
        price: 15_000,
      })
    ).toBe('https://ogabassey.com/products/mystery-adapter');
  });

  it('uses the joined category slug over a stale canonical_url', () => {
    expect(
      buildProductCanonicalUrl('https://ogabassey.com/', {
        id: 'p-1',
        name: 'Riversong Motive 5T Smart Watch',
        slug: 'riversong-motive-5t-smart-watch',
        canonical_url: '/smartwatches/riversong-motive-5t-smart-watch',
        categories: { id: 'c-1', name: 'Accessories', slug: 'accessories' },
        category: 'Accessories',
        price: 30_600,
      })
    ).toBe('https://ogabassey.com/accessories/riversong-motive-5t-smart-watch');
  });

  it('resolves category from product_categories join array when present', () => {
    expect(
      buildProductCanonicalUrl('https://ogabassey.com', {
        id: 'p-2',
        name: 'iPhone 16 Pro',
        slug: 'iphone-16-pro',
        product_categories: [
          {
            categories: { id: 'c-2', name: 'Smartphones', slug: 'smartphones' },
          },
        ],
        price: 1_500_000,
      })
    ).toBe('https://ogabassey.com/smartphones/iphone-16-pro');
  });

  it('resolves category when categories is returned as a PostgREST array', () => {
    expect(
      buildProductCanonicalUrl('https://ogabassey.com', {
        id: 'p-3',
        name: 'MacBook Air M3',
        slug: 'macbook-air-m3',
        categories: [{ id: 'c-3', name: 'Laptops', slug: 'laptops' }],
        price: 1_800_000,
      })
    ).toBe('https://ogabassey.com/laptops/macbook-air-m3');
  });

  it('uses legacy category text when no category relation is present', () => {
    expect(
      buildProductCanonicalUrl('https://ogabassey.com', {
        id: 'p-4',
        name: 'PS5 Controller',
        slug: 'ps5-controller',
        category: 'Gaming Accessories',
        price: 95_000,
      })
    ).toBe('https://ogabassey.com/gaming-accessories/ps5-controller');
  });
});
