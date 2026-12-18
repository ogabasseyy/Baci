import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchHomeGridProducts } from './fetch-home-grid-products';

describe('fetchHomeGridProducts', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('fetches and maps API products without description, preserving imageless items', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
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
          {
            id: 'prod-10',
            name: 'Imageless Accessory',
            slug: 'imageless-accessory',
            price: 5_000,
            images: [],
            category: 'Accessories',
          },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchHomeGridProducts({
      ids: ['prod-9', 'prod-10'],
      limit: 24,
      merchantId: '11111111-1111-4111-8111-111111111111',
    });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/storefront/products?compact=true&merchant_id=11111111-1111-4111-8111-111111111111&ids=prod-9%2Cprod-10',
      expect.any(Object)
    );
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
      id: 'prod-9',
      name: 'iPhone 16 Pro',
      price: '₦1,500,000',
      image: '/p9.jpg',
      image_alt: 'iPhone 16 Pro',
    });
    expect(result[0]).not.toHaveProperty('description');
    expect(result[1]).toMatchObject({
      id: 'prod-10',
      name: 'Imageless Accessory',
      image: '',
    });
  });

  it('chunks requests by 50 when more than 50 remaining IDs are provided', async () => {
    const ids = Array.from({ length: 55 }, (_, i) => `prod-${i + 1}`);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          products: ids.slice(0, 50).map((id) => ({
            id,
            name: `Name ${id}`,
            price: 1000,
          })),
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          products: ids.slice(50).map((id) => ({
            id,
            name: `Name ${id}`,
            price: 1000,
          })),
        }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchHomeGridProducts({
      ids,
      limit: 55,
      merchantId: '11111111-1111-4111-8111-111111111111',
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result).toHaveLength(55);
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

  it('logs a warning when dropping partially malformed product items from a page', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          products: [
            { id: 'prod-10', name: 'Pixel 10', price: 1_250_000 },
            { invalid: true },
          ],
        }),
      })
    );

    const result = await fetchHomeGridProducts({
      limit: 24,
      storeSlug: 'ogabassey',
    });

    expect(result).toHaveLength(1);
    expect(warnSpy).toHaveBeenCalledWith(
      '[HomeProductGrid] Dropped malformed product items from response',
      expect.objectContaining({ dropped: 1 })
    );
    warnSpy.mockRestore();
  });
});
