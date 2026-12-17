import { afterEach, describe, expect, it, vi } from 'vitest';
import { brandAuthorityTaxonomy } from './brand-authority-taxonomy';
import { getCachedBrandAuthorityInventory } from './get-cached-brand-authority-inventory';

vi.mock('next/cache', () => ({ cacheLife: vi.fn(), cacheTag: vi.fn() }));

const merchantId = 'merchant-1';
const googleEntry = brandAuthorityTaxonomy.getEntry('smartphones', 'google');
if (!googleEntry) {
  throw new Error('Expected Google smartphone taxonomy entry');
}

function stubGateway(
  resolve: (url: URL, init?: RequestInit) => Response | unknown
) {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://catalog.example');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'test-key');
  const gateway = vi.fn(
    async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input);
      const outcome = await resolve(url, init);
      return outcome instanceof Response ? outcome : Response.json(outcome);
    }
  );
  vi.stubGlobal('fetch', gateway);
  return gateway;
}

describe('unbounded brand authority inventory HTTP transport', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('uses RPC + PK id=in.(...) hydration end-to-end with real postgrest-js and hydrateAndSanitizePublicProducts', async () => {
    const fullRow = {
      id: 'p-google-1',
      name: 'Google Pixel 9 Pro',
      slug: 'google-pixel-9-pro',
      description: 'Flagship Pixel',
      images: ['https://cdn.example.com/pixel-9-pro.jpg'],
      category: 'Smartphones',
      brand: 'Google',
      price: 1_200_000,
      compare_at_price: null,
      condition: 'new',
      stock: 4,
      stock_quantity: 4,
      manage_stock: true,
      is_parent: true,
      parent_product_id: null,
      product_key_specs: { chipset: 'Tensor G4' },
      has_condition_offers: false,
      updated_at: '2026-12-16T06:00:00Z',
      categories: { id: 'cat-1', name: 'Smartphones', slug: 'smartphones' },
      product_categories: [
        {
          categories: { id: 'cat-1', name: 'Smartphones', slug: 'smartphones' },
        },
      ],
      fulfillment_details: { imei: 'secret-imei' },
    };

    const gateway = stubGateway((url) => {
      if (
        url.pathname.endsWith('/rpc/get_storefront_brand_authority_pool_v1')
      ) {
        return {
          categoryAvailable: true,
          truncated: false,
          products: [{ id: fullRow.id }],
        };
      }
      if (url.pathname === '/rest/v1/products') {
        const select = url.searchParams.get('select') ?? '';
        if (select.includes('inventory_tracking_policy')) {
          return [
            {
              id: fullRow.id,
              inventory_tracking_policy: 'off',
              has_variants: false,
              status: 'active',
            },
          ];
        }
        return [fullRow];
      }
      if (url.pathname === '/rest/v1/product_variants') {
        return [];
      }
      throw new Error(`Unexpected gateway call: ${url.pathname}${url.search}`);
    });

    const result = await getCachedBrandAuthorityInventory(
      merchantId,
      'smartphones',
      googleEntry
    );

    expect(result.productCount).toBe(1);
    expect(result.products[0]).toMatchObject({
      id: 'p-google-1',
      images: ['https://cdn.example.com/pixel-9-pro.jpg'],
      description: 'Flagship Pixel',
    });
    expect(result.products[0]).not.toHaveProperty('fulfillment_details');

    const rpcCallUrl = new URL(String(gateway.mock.calls[0]?.[0]));
    expect(rpcCallUrl.pathname).toBe(
      '/rest/v1/rpc/get_storefront_brand_authority_pool_v1'
    );

    const pkCallUrl = new URL(String(gateway.mock.calls[1]?.[0]));
    expect(pkCallUrl.pathname).toBe('/rest/v1/products');
    expect(pkCallUrl.searchParams.get('id')).toBe('in.(p-google-1)');
    expect(pkCallUrl.searchParams.get('select')).toContain('description');
    expect(pkCallUrl.searchParams.get('select')).toContain('images');
    expect(pkCallUrl.searchParams.get('select')).toContain('has_variants');
    expect(pkCallUrl.searchParams.get('brand')).toBeNull();
  });

  it('makes a single fetch attempt on TimeoutError during PK hydration (retry(false))', async () => {
    const gateway = stubGateway((url) => {
      if (
        url.pathname.endsWith('/rpc/get_storefront_brand_authority_pool_v1')
      ) {
        return {
          categoryAvailable: true,
          truncated: false,
          products: [{ id: 'p-google-1' }],
        };
      }
      if (url.pathname === '/rest/v1/products') {
        throw new DOMException('The operation timed out', 'TimeoutError');
      }
      throw new Error(`Unexpected gateway call: ${url.pathname}`);
    });

    await expect(
      getCachedBrandAuthorityInventory(merchantId, 'smartphones', googleEntry)
    ).rejects.toMatchObject({
      message: expect.stringContaining('TimeoutError'),
    });
    // 1 RPC call + 1 PK hydration call (never 4 retries!)
    expect(gateway).toHaveBeenCalledTimes(2);
  });

  it('makes a single fetch attempt on TimeoutError during paginated fallback (retry(false))', async () => {
    const gateway = stubGateway((url) => {
      if (
        url.pathname.endsWith('/rpc/get_storefront_brand_authority_pool_v1')
      ) {
        return Response.json(
          { code: 'PGRST202', message: 'missing rpc' },
          { status: 404 }
        );
      }
      if (url.pathname === '/rest/v1/products') {
        throw new DOMException('The operation timed out', 'TimeoutError');
      }
      throw new Error(`Unexpected gateway call: ${url.pathname}`);
    });

    await expect(
      getCachedBrandAuthorityInventory(merchantId, 'smartphones', googleEntry)
    ).rejects.toMatchObject({
      message: expect.stringContaining('TimeoutError'),
    });
    // 1 RPC call + 1 paginated scan call (never 4 retries!)
    expect(gateway).toHaveBeenCalledTimes(2);
  });

  it('falls back to /rest/v1/products (never /rest/v1/categories) when RPC returns PGRST202', async () => {
    const gateway = stubGateway((url) => {
      if (
        url.pathname.endsWith('/rpc/get_storefront_brand_authority_pool_v1')
      ) {
        return Response.json(
          { code: 'PGRST202', message: 'missing rpc' },
          { status: 404 }
        );
      }
      if (url.pathname === '/rest/v1/products') {
        return [];
      }
      throw new Error(`Unexpected gateway call: ${url.pathname}`);
    });

    const result = await getCachedBrandAuthorityInventory(
      merchantId,
      'smartphones',
      googleEntry
    );

    expect(result.products).toEqual([]);
    expect(gateway).toHaveBeenCalledTimes(2);
    const fallbackUrl = new URL(String(gateway.mock.calls[1]?.[0]));
    expect(fallbackUrl.pathname).toBe('/rest/v1/products');
    expect(fallbackUrl.searchParams.get('brand')).toBe('ilike.Google');
    expect(fallbackUrl.searchParams.get('limit')).toBe('100');
  });
});
