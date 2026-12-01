import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Product } from '../types';
import {
  buildHomeGridProductsEndpoint,
  fetchHomeGridProducts,
  mergeHomeGridProducts,
} from './fetch-home-grid-products';

describe('buildHomeGridProductsEndpoint', () => {
  it('uses /api/storefront/products with merchant_id when merchantId is a valid UUID', () => {
    const url = buildHomeGridProductsEndpoint({
      limit: 32,
      merchantId: '11111111-1111-4111-8111-111111111111',
      storeSlug: 'ogabassey',
    });

    expect(url).toBe(
      '/api/storefront/products?limit=32&compact=true&has_images=true&merchant_id=11111111-1111-4111-8111-111111111111'
    );
  });

  it('falls back to /api/storefront/[slug]/products when merchantId is missing or non-UUID', () => {
    const url = buildHomeGridProductsEndpoint({
      limit: 80,
      merchantId: 'ogabassey-preview',
      storeSlug: 'ogabassey',
    });

    expect(url).toBe(
      '/api/storefront/ogabassey/products?limit=50&compact=true&has_images=true'
    );
  });

  it('returns null when neither merchantId nor storeSlug is provided', () => {
    expect(buildHomeGridProductsEndpoint({ limit: 24 })).toBeNull();
  });
});

describe('fetchHomeGridProducts', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('fetches and maps API products without description', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          products: [
            {
              id: 'prod-9',
              name: 'iPhone 16 Pro',
              slug: 'iphone-16-pro',
              price: 1_500_000,
              description: 'Ignored on home cards',
              images: [{ url: '/p9.jpg', alt: 'iPhone 16 Pro', order: 0 }],
              category: 'Smartphones',
              category_slug: 'smartphones',
              condition: 'new',
            },
          ],
        }),
      })
    );

    const result = await fetchHomeGridProducts({
      limit: 24,
      merchantId: '11111111-1111-4111-8111-111111111111',
    });

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: 'prod-9',
      name: 'iPhone 16 Pro',
      price: '₦1,500,000',
      image: '/p9.jpg',
      image_alt: 'iPhone 16 Pro',
    });
    expect(result[0]).not.toHaveProperty('description');
  });

  it('throws when the API response is not ok', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
      })
    );

    await expect(
      fetchHomeGridProducts({ limit: 24, storeSlug: 'ogabassey' })
    ).rejects.toThrow('Failed to fetch home products (500)');
  });

  it('throws on malformed payload shape and coerces numeric string prices', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({ products: 'invalid' }),
      })
    );

    await expect(
      fetchHomeGridProducts({ limit: 24, storeSlug: 'ogabassey' })
    ).rejects.toThrow('Unexpected storefront products response shape');

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({ products: [{ bad: true }] }),
      })
    );

    await expect(
      fetchHomeGridProducts({ limit: 24, storeSlug: 'ogabassey' })
    ).rejects.toThrow('Malformed storefront product items in response');

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          products: [{ id: 'prod-10', name: 'Pixel 10', price: '1250000' }],
        }),
      })
    );

    const coerced = await fetchHomeGridProducts({
      limit: 24,
      storeSlug: 'ogabassey',
    });
    expect(coerced).toHaveLength(1);
    expect(coerced[0]?.rawPrice).toBe(1_250_000);
  });
});

describe('mergeHomeGridProducts', () => {
  const makeCard = (
    id: string,
    category = 'Accessories'
  ): Product => ({
    id,
    name: `Item ${id}`,
    price: '₦10,000',
    image: `/${id}.jpg`,
    category,
  });

  it('keeps initial products pinned first, deduplicates, and prioritizes smartphones in the tail', () => {
    const initial = [makeCard('1', 'Smartphones'), makeCard('2', 'Laptops')];
    const fetched = [
      makeCard('2', 'Laptops'),
      makeCard('3', 'Accessories'),
      makeCard('4', 'Smartphones'),
    ];

    const merged = mergeHomeGridProducts(initial, fetched, 4);

    expect(merged.map((product) => product.id)).toEqual(['1', '2', '4', '3']);
  });
});
