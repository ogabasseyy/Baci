import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPublicClient } from '@/lib/supabase/public';
import { brandAuthorityTaxonomy } from './brand-authority-taxonomy';
import { getCachedBrandAuthorityInventory } from './get-cached-brand-authority-inventory';
import { readBrandAuthorityEligibilityPool } from './read-brand-authority-eligibility-pool';

vi.mock('next/cache', () => ({ cacheLife: vi.fn(), cacheTag: vi.fn() }));

const merchantId = 'merchant-1';

const product = {
  id: 'product-1',
  name: 'iPhone 15',
  slug: 'iphone-15',
  brand: 'Apple',
  category: 'Smartphones',
  price: 100,
  stock: 2,
  inventory_anchor: [],
};

function readInventory(brandKey = 'apple', literalBrand?: string) {
  const entry = brandAuthorityTaxonomy.getEntry('smartphones', brandKey);
  if (!entry) throw new Error(`Missing taxonomy entry for ${brandKey}`);
  return getCachedBrandAuthorityInventory(
    merchantId,
    'smartphones',
    { ...entry, brandQueryValue: literalBrand ?? entry.brandQueryValue },
    { maxProducts: 300 }
  );
}

function stubGateway(
  resolve: (url: URL, init?: RequestInit) => Response | unknown,
  responseLatencyMs = 0
) {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://catalog.example');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'test-key');
  const gateway = vi.fn(
    async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (responseLatencyMs > 0) {
        await new Promise((done) => setTimeout(done, responseLatencyMs));
      }
      const outcome = resolve(url, init);
      return outcome instanceof Response ? outcome : Response.json(outcome);
    }
  );
  vi.stubGlobal('fetch', gateway);
  return gateway;
}

describe('bounded brand authority inventory transport', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('uses the single-round-trip RPC when available without extra hydration calls', async () => {
    vi.useFakeTimers();
    const rpcProduct = {
      ...product,
      inventory_tracking_policy: 'serialized_strict',
      serialized_stock_hydrated: true,
    };
    const gateway = stubGateway((url) => {
      if (
        url.pathname.endsWith('/rpc/get_storefront_brand_authority_pool_v1')
      ) {
        return {
          categoryAvailable: true,
          truncated: false,
          products: [rpcProduct],
        };
      }
      throw new Error(`Unexpected gateway call: ${url.pathname}`);
    }, 600);

    await Promise.all([
      expect(readInventory('apple', ' Apple ')).resolves.toMatchObject({
        productCount: 1,
        products: [expect.objectContaining({ id: product.id, stock: 2 })],
      }),
      vi.advanceTimersByTimeAsync(1000),
    ]);

    expect(gateway).toHaveBeenCalledTimes(1);
    const call = gateway.mock.calls[0];
    const url = new URL(String(call?.[0]));
    expect(url.pathname).toBe(
      '/rest/v1/rpc/get_storefront_brand_authority_pool_v1'
    );
    const body = JSON.parse(String(call?.[1]?.body ?? '{}'));
    expect(body).toEqual({
      p_merchant_id: merchantId,
      p_category_slug: 'smartphones',
      p_brands: ['Apple', 'iPhone'],
      p_max_products: 300,
    });
  });

  it.each([
    { code: 'PGRST202', status: 404, label: 'PostgREST PGRST202' },
    { code: '42883', status: 404, label: 'Postgres 42883' },
  ])('falls back gracefully to PostgREST query when RPC returns $label', async ({
    code,
    status,
  }) => {
    const gateway = stubGateway((url) => {
      if (
        url.pathname.endsWith('/rpc/get_storefront_brand_authority_pool_v1')
      ) {
        return Response.json(
          { code, message: 'function not found' },
          { status }
        );
      }
      if (url.searchParams.get('select')?.includes('store:merchants')) {
        return [{ id: 'category-1', store: { pool: [product] } }];
      }
      throw new Error(`Unexpected fallback call: ${url.pathname}`);
    });

    await expect(readInventory('apple', ' Apple ')).resolves.toMatchObject({
      productCount: 1,
      products: [expect.objectContaining({ id: product.id, stock: 2 })],
    });

    expect(gateway).toHaveBeenCalledTimes(2);
    const fallbackUrl = new URL(String(gateway.mock.calls[1]?.[0]));
    const headers = new Headers(gateway.mock.calls[1]?.[1]?.headers);
    expect(headers.get('accept')).toBe(
      'application/vnd.pgrst.array+json;nulls=stripped'
    );
    expect(fallbackUrl.pathname).toBe('/rest/v1/categories');
    expect(Object.fromEntries(fallbackUrl.searchParams)).toMatchObject({
      merchant_id: `eq.${merchantId}`,
      slug: 'eq.smartphones',
      is_active: 'eq.true',
      'store.pool.merchant_id': `eq.${merchantId}`,
      'store.pool.status': 'eq.active',
      'store.pool.order': 'updated_at.desc,id.asc',
      'store.pool.limit': '301',
      'store.pool.inventory_anchor.merchant_id': `eq.${merchantId}`,
      'store.pool.inventory_anchor.is_inventory_anchor': 'eq.true',
    });
    const brandFilter = fallbackUrl.searchParams.get('store.pool.or');
    expect(brandFilter).toContain('brand.ilike.Apple)');
    expect(brandFilter).toContain('brand.ilike.iPhone)');
  });

  it('does not fall back to PostgREST on non-missing RPC database errors', async () => {
    const gateway = stubGateway((url) => {
      if (
        url.pathname.endsWith('/rpc/get_storefront_brand_authority_pool_v1')
      ) {
        return Response.json(
          { code: '57014', message: 'statement timeout' },
          { status: 500 }
        );
      }
      throw new Error(`Unexpected fallback call: ${url.pathname}`);
    });

    await expect(readInventory('apple')).rejects.toMatchObject({
      code: '57014',
    });
    expect(gateway).toHaveBeenCalledTimes(1);
  });

  it('keeps the parent and exact brand filters on the single-brand fallback pool', async () => {
    const gateway = stubGateway((url) => {
      if (
        url.pathname.endsWith('/rpc/get_storefront_brand_authority_pool_v1')
      ) {
        return Response.json(
          { code: 'PGRST202', message: 'missing' },
          { status: 404 }
        );
      }
      return [{ id: 'category-1', store: { pool: [] } }];
    });

    await expect(readInventory('samsung', ' Samsung ')).resolves.toMatchObject({
      products: [],
    });

    const url = new URL(String(gateway.mock.calls[1]?.[0]));
    expect(url.searchParams.get('store.pool.brand')).toBe('ilike.Samsung');
    expect(url.searchParams.get('store.pool.or')).toBe(
      '(is_parent.eq.true,parent_product_id.is.null)'
    );
  });

  it('uses the merchant foreign keys declared in the database schema on fallback', async () => {
    const gateway = stubGateway((url) => {
      if (
        url.pathname.endsWith('/rpc/get_storefront_brand_authority_pool_v1')
      ) {
        return Response.json(
          { code: 'PGRST202', message: 'missing' },
          { status: 404 }
        );
      }
      return [{ id: 'category-1', store: { pool: [] } }];
    });
    await readInventory();

    const url = new URL(String(gateway.mock.calls[1]?.[0]));
    const selection = url.searchParams.get('select') ?? '';
    const categoryHint = selection.match(/store:merchants!(\w+)\(/)?.[1];
    const productHint = selection.match(/pool:products!(\w+)\(/)?.[1];
    const schema = readFileSync(
      new URL(
        '../../../../../supabase/migrations/20260418000000_baseline.sql',
        import.meta.url
      ),
      'utf8'
    );
    for (const [table, hint] of [
      ['categories', categoryHint],
      ['products', productHint],
    ]) {
      expect(hint).toBeDefined();
      expect(schema).toContain(
        `ALTER TABLE ONLY "public"."${table}"\n    ADD CONSTRAINT "${hint}" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id")`
      );
    }
  });

  it('round-trips ampersands and plus signs via the RPC body', async () => {
    const gateway = stubGateway(() => ({
      categoryAvailable: true,
      truncated: false,
      products: [],
    }));
    await readInventory('apple', 'Sound & Audio+');

    const body = JSON.parse(String(gateway.mock.calls[0]?.[1]?.body ?? '{}'));
    expect(body.p_brands).toContain('Sound & Audio+');
  });

  it('stops an already cancelled inventory read before network I/O', async () => {
    const gateway = stubGateway(() => []);
    const client = createPublicClient({
      clientInfo: 'test-brand-authority',
      signal: AbortSignal.abort(new Error('Inventory request cancelled')),
    });

    await expect(
      readBrandAuthorityEligibilityPool(
        client,
        merchantId,
        'smartphones',
        ['Apple'],
        300
      )
    ).rejects.toMatchObject({
      message: expect.stringContaining('Inventory request cancelled'),
    });
    expect(gateway).not.toHaveBeenCalled();
  });

  it('distinguishes an active category with no brand products from an unavailable category', async () => {
    const gateway = stubGateway(() => ({
      categoryAvailable: true,
      truncated: false,
      products: [],
    }));
    await expect(readInventory()).resolves.toMatchObject({ products: [] });

    gateway.mockResolvedValueOnce(
      Response.json({
        categoryAvailable: false,
        truncated: false,
        products: [],
      })
    );
    await expect(readInventory()).rejects.toThrow('category unavailable');
  });

  it.each([
    { brands: [], label: 'no brands' },
    { brands: [' '], label: 'blank brand' },
    { brands: ['App%'], label: 'single-brand wildcard' },
    { brands: ['Apple', 'Phone, Pro'], label: 'multi-brand separator' },
    { brands: ['Apple', 'Phone: Pro'], label: 'reserved colon' },
  ])('rejects $label before querying the gateway', async ({ brands }) => {
    const gateway = stubGateway(() => ({
      categoryAvailable: true,
      truncated: false,
      products: [],
    }));
    const client = createPublicClient({ clientInfo: 'test-brand-authority' });

    await expect(
      readBrandAuthorityEligibilityPool(
        client,
        merchantId,
        'smartphones',
        brands,
        300
      )
    ).rejects.toThrow('Invalid brand authority filter');
    expect(gateway).not.toHaveBeenCalled();
  });

  it('falls back to the PostgREST query path when > 25 brands are requested', async () => {
    const brands = Array.from({ length: 26 }, (_, i) => `Brand${i + 1}`);
    const gateway = stubGateway((url) => {
      if (
        url.pathname.endsWith('/rpc/get_storefront_brand_authority_pool_v1')
      ) {
        throw new Error('RPC should be skipped when > 25 normalized brands');
      }
      if (url.searchParams.get('select')?.includes('store:merchants')) {
        return [{ id: 'category-1', store: { pool: [product] } }];
      }
      throw new Error(`Unexpected call: ${url.pathname}`);
    });
    const client = createPublicClient({ clientInfo: 'test-brand-authority' });

    await expect(
      readBrandAuthorityEligibilityPool(
        client,
        merchantId,
        'smartphones',
        brands,
        300
      )
    ).resolves.toEqual({
      products: [expect.objectContaining({ id: product.id })],
      truncated: false,
    });
    expect(gateway).toHaveBeenCalledTimes(1);
    const fallbackUrl = new URL(String(gateway.mock.calls[0]?.[0]));
    expect(fallbackUrl.pathname).toBe('/rest/v1/categories');
  });

  it('propagates RPC truncated: true even when returned row count does not exceed maxProducts, and validates boolean type', async () => {
    const gateway = stubGateway(() => ({
      categoryAvailable: true,
      truncated: true,
      products: [product],
    }));
    const client = createPublicClient({ clientInfo: 'test-brand-authority' });

    await expect(
      readBrandAuthorityEligibilityPool(
        client,
        merchantId,
        'smartphones',
        ['Apple'],
        300
      )
    ).resolves.toEqual({
      products: [expect.objectContaining({ id: product.id })],
      truncated: true,
    });

    gateway.mockResolvedValueOnce(
      Response.json({
        categoryAvailable: true,
        truncated: 'yes',
        products: [product],
      })
    );
    await expect(
      readBrandAuthorityEligibilityPool(
        client,
        merchantId,
        'smartphones',
        ['Apple'],
        300
      )
    ).rejects.toThrow('Invalid brand authority pool response');
  });

  it('preserves category and stock eligibility when nullable fields are absent', async () => {
    const sparseProduct = {
      id: product.id,
      name: product.name,
      slug: product.slug,
      brand: product.brand,
      price: product.price,
      manage_stock: false,
      serialized_stock_hydrated: true,
    };
    const linkedProduct = {
      ...sparseProduct,
      product_categories: [
        { categories: { id: 'category-1', slug: 'smartphones' } },
      ],
    };
    const gateway = stubGateway(() => ({
      categoryAvailable: true,
      truncated: false,
      products: [
        linkedProduct,
        { ...sparseProduct, id: 'no-category' },
        { ...linkedProduct, id: 'no-stock', manage_stock: true },
      ],
    }));

    await expect(readInventory()).resolves.toMatchObject({
      productCount: 1,
      products: [expect.objectContaining({ id: linkedProduct.id })],
    });
    expect(gateway).toHaveBeenCalledTimes(1);
  });

  it('returns undefined without calling PostgREST categories fallback when fallbackOnMissingRpc is false', async () => {
    const gateway = stubGateway((url) => {
      if (
        url.pathname.endsWith('/rpc/get_storefront_brand_authority_pool_v1')
      ) {
        return Response.json(
          { code: 'PGRST202', message: 'missing function' },
          { status: 404 }
        );
      }
      throw new Error(`Unexpected fallback call: ${url.pathname}`);
    });
    const client = createPublicClient({ clientInfo: 'test-brand-authority' });

    await expect(
      readBrandAuthorityEligibilityPool(
        client,
        merchantId,
        'smartphones',
        ['Google'],
        300,
        { fallbackOnMissingRpc: false }
      )
    ).resolves.toBeUndefined();
    expect(gateway).toHaveBeenCalledTimes(1);

    const manyBrands = Array.from({ length: 26 }, (_, i) => `Brand${i + 1}`);
    await expect(
      readBrandAuthorityEligibilityPool(
        client,
        merchantId,
        'smartphones',
        manyBrands,
        300,
        { fallbackOnMissingRpc: false }
      )
    ).resolves.toBeUndefined();
    expect(gateway).toHaveBeenCalledTimes(1);
  });
});
