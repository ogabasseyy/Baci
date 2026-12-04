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
    { timeoutMs: 1000, maxProducts: 300 }
  );
}

function stubGateway(resolve: (url: URL) => unknown, responseLatencyMs = 0) {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://catalog.example');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'test-key');
  const gateway = vi.fn(
    async (input: URL | RequestInfo, _init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (responseLatencyMs > 0) {
        await new Promise((done) => setTimeout(done, responseLatencyMs));
      }
      return Response.json(resolve(url));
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

  it('uses one category-gated gateway read when two sequential reads exceed the 1s deadline', async () => {
    vi.useFakeTimers();
    const gateway = stubGateway((url) => {
      if (url.pathname.endsWith('/products')) return [product];
      if (url.searchParams.get('select')?.includes('store:merchants')) {
        return [{ id: 'category-1', store: { pool: [product] } }];
      }
      return [{ id: 'category-1', name: 'Smartphones', is_active: true }];
    }, 600);

    await Promise.all([
      expect(readInventory('apple', ' Apple ')).resolves.toMatchObject({
        productCount: 1,
        products: [expect.objectContaining({ id: product.id, stock: 2 })],
      }),
      vi.advanceTimersByTimeAsync(1000),
    ]);

    expect(gateway).toHaveBeenCalledTimes(1);
    const url = new URL(String(gateway.mock.calls[0]?.[0]));
    const headers = new Headers(gateway.mock.calls[0]?.[1]?.headers);
    // For GET, the SDK unwraps the gateway's one-row array in maybeSingle().
    expect(headers.get('accept')).toBe(
      'application/vnd.pgrst.array+json;nulls=stripped'
    );
    expect(url.pathname).toBe('/rest/v1/categories');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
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
    const brandFilter = url.searchParams.get('store.pool.or');
    expect(brandFilter).toContain('brand.ilike.Apple)');
    expect(brandFilter).toContain('brand.ilike.iPhone)');
  });

  it('keeps the parent and exact brand filters on the single-brand pool', async () => {
    const gateway = stubGateway(() => [
      { id: 'category-1', store: { pool: [] } },
    ]);

    await expect(readInventory('samsung', ' Samsung ')).resolves.toMatchObject({
      products: [],
    });

    const url = new URL(String(gateway.mock.calls[0]?.[0]));
    expect(url.searchParams.get('store.pool.brand')).toBe('ilike.Samsung');
    expect(url.searchParams.get('store.pool.or')).toBe(
      '(is_parent.eq.true,parent_product_id.is.null)'
    );
  });

  it('uses the merchant foreign keys declared in the database schema', async () => {
    const gateway = stubGateway(() => [
      { id: 'category-1', store: { pool: [] } },
    ]);
    await readInventory();

    const url = new URL(String(gateway.mock.calls[0]?.[0]));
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

  it('round-trips ampersands and plus signs inside an alias filter', async () => {
    const gateway = stubGateway(() => [
      { id: 'category-1', store: { pool: [] } },
    ]);
    await readInventory('apple', 'Sound & Audio+');

    const url = new URL(String(gateway.mock.calls[0]?.[0]));
    expect(url.searchParams.get('store.pool.or')).toContain(
      'brand.ilike.Sound & Audio+)'
    );
    expect(url.searchParams.get('store.pool.status')).toBe('eq.active');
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
    const gateway = stubGateway(() => [
      { id: 'category-1', store: { pool: [] } },
    ]);
    await expect(readInventory()).resolves.toMatchObject({ products: [] });

    gateway.mockResolvedValueOnce(Response.json([]));
    await expect(readInventory()).rejects.toThrow('category unavailable');
  });

  it.each([
    { brands: [], label: 'no brands' },
    { brands: [' '], label: 'blank brand' },
    { brands: ['App%'], label: 'single-brand wildcard' },
    { brands: ['Apple', 'Phone, Pro'], label: 'multi-brand separator' },
    { brands: ['Apple', 'Phone: Pro'], label: 'reserved colon' },
  ])('rejects $label before querying the gateway', async ({ brands }) => {
    const gateway = stubGateway(() => [
      { id: 'category-1', store: { pool: [] } },
    ]);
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

  it('preserves category and stock eligibility when nullable fields are absent', async () => {
    const sparseProduct = {
      id: product.id,
      name: product.name,
      slug: product.slug,
      brand: product.brand,
      price: product.price,
      manage_stock: false,
    };
    const linkedProduct = {
      ...sparseProduct,
      product_categories: [
        { categories: { id: 'category-1', slug: 'smartphones' } },
      ],
    };
    const gateway = stubGateway(() => [
      {
        id: 'category-1',
        store: {
          pool: [
            linkedProduct,
            { ...sparseProduct, id: 'no-category' },
            { ...linkedProduct, id: 'no-stock', manage_stock: true },
          ],
        },
      },
    ]);

    await expect(readInventory()).resolves.toMatchObject({
      productCount: 1,
      products: [expect.objectContaining({ id: linkedProduct.id })],
    });
    expect(gateway).toHaveBeenCalledTimes(1);
  });
});
