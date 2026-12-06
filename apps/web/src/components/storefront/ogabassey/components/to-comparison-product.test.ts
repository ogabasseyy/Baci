import { describe, expect, it } from 'vitest';
import type { SearchResultProduct } from './comparison-search-types';
import { toComparisonProduct } from './to-comparison-product';

describe('toComparisonProduct', () => {
  const formatPrice = (price: number) => `₦${price.toLocaleString('en-US')}`;

  it('maps complete search result fields, prefers imageLarge, and builds specs', () => {
    const raw: SearchResultProduct = {
      brand: 'Apple',
      categories: { id: 'cat-1', name: 'Smartphones', slug: 'smartphones' },
      category: 'Phones',
      category_slug: 'phones',
      condition: 'open_box',
      description: 'Flagship phone',
      id: 'prod-1',
      image: 'https://cdn.ogabassey.com/small.webp',
      imageLarge: 'https://cdn.ogabassey.com/large.webp',
      name: 'iPhone 15 Pro',
      price: 1500000,
      product_key_specs: { ram_gb: 8, storage_gb: 256 },
      rating: 4.8,
      slug: 'iphone-15-pro',
    };

    const product = toComparisonProduct(raw, formatPrice, 'merchant-1');

    expect(product).toMatchObject({
      brand: 'Apple',
      category: 'Smartphones',
      categorySlug: 'smartphones',
      condition: 'open_box',
      description: 'Flagship phone',
      id: 'prod-1',
      image: 'https://cdn.ogabassey.com/large.webp',
      images: ['https://cdn.ogabassey.com/large.webp'],
      merchantId: 'merchant-1',
      name: 'iPhone 15 Pro',
      price: '₦1,500,000',
      rating: 4.8,
      rawPrice: 1500000,
      slug: 'iphone-15-pro',
    });
    expect(Array.isArray(product.specs)).toBe(true);
    expect(Array.isArray(product.detailedSpecs)).toBe(true);
  });

  it('falls back to image, default rating/description/condition, and skips unsupported category slugs', () => {
    const raw: SearchResultProduct = {
      categories: { id: 'cat-2', name: 'Gadgets', slug: 'N/A' },
      category: 'Audio',
      category_slug: '  audio-gear  ',
      condition: 'not-a-condition',
      id: 42,
      image: 'https://cdn.ogabassey.com/fallback.webp',
      name: 'Studio Buds',
      price: 85000,
    };

    const product = toComparisonProduct(raw, formatPrice);

    expect(product.image).toBe('https://cdn.ogabassey.com/fallback.webp');
    expect(product.images).toEqual(['https://cdn.ogabassey.com/fallback.webp']);
    expect(product.description).toBe('');
    expect(product.rating).toBe(0);
    expect(product.condition).toBe('new');
    expect(product.categorySlug).toBe('audio-gear');
    expect(product.merchantId).toBeUndefined();
  });

  it('leaves categorySlug undefined when all slug candidates are blank or unsupported', () => {
    const raw: SearchResultProduct = {
      category_slug: 'unknown',
      id: 'prod-3',
      name: 'Mystery Item',
      price: 1000,
    };

    const product = toComparisonProduct(raw, formatPrice);

    expect(product.image).toBe('');
    expect(product.images).toEqual(['']);
    expect(product.categorySlug).toBeUndefined();
    expect(product.condition).toBe('new');
  });
});
