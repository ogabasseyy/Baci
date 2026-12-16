import { cacheLife, cacheTag } from 'next/cache';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { brandAuthorityTaxonomy } from './brand-authority-taxonomy';
import {
  BRAND_AUTHORITY_PRODUCTS_SELECT,
  getCachedBrandAuthorityInventory,
} from './get-cached-brand-authority-inventory';

const mockHydrate = vi.fn();
const mockCreateClient = vi.fn();

vi.mock('next/cache', () => ({ cacheLife: vi.fn(), cacheTag: vi.fn() }));
vi.mock('@/lib/hydrate-public-products', () => ({
  hydrateAndSanitizePublicProducts: (...args: unknown[]) =>
    mockHydrate(...args),
}));
vi.mock('@/lib/storefront-category/brand-authority-public-data', () => ({
  brandAuthorityPublicData: {
    createClient: (...args: unknown[]) => mockCreateClient(...args),
  },
}));

const googleEntry = brandAuthorityTaxonomy.getEntry('smartphones', 'google');
const xiaomiEntry = brandAuthorityTaxonomy.getEntry('smartphones', 'xiaomi');
if (!googleEntry || !xiaomiEntry) {
  throw new Error('Expected Google and Xiaomi smartphone taxonomy entries');
}

function makeProduct(id: string, updatedAt: string, brand = 'Google') {
  return {
    id,
    name: `${brand} Phone ${id}`,
    slug: `${brand.toLowerCase()}-${id}`,
    description: `Description for ${id}`,
    images: [`https://cdn.example.com/${id}.jpg`],
    category: 'Smartphones',
    brand,
    price: 500_000,
    compare_at_price: null,
    condition: 'new',
    stock: 3,
    stock_quantity: 3,
    manage_stock: true,
    is_parent: true,
    parent_product_id: null,
    product_key_specs: { chipset: 'Tensor G4' },
    has_condition_offers: false,
    updated_at: updatedAt,
    categories: { id: 'cat-1', name: 'Smartphones', slug: 'smartphones' },
    product_categories: [
      { categories: { id: 'cat-1', name: 'Smartphones', slug: 'smartphones' } },
    ],
  };
}

function createMockSupabase(options?: {
  rpcResult?:
    | { data: unknown; error: unknown }
    | (() => Promise<{ data: unknown; error: unknown }>);
  pkResults?: Array<{ data: unknown; error: unknown }>;
  rangeResults?: Array<{ data: unknown; error: unknown }>;
}) {
  const fromCalls: string[] = [];
  const selectCalls: string[] = [];
  const eqCalls: [string, unknown][] = [];
  const inCalls: [string, unknown[]][] = [];
  const ilikeCalls: [string, unknown][] = [];
  const orCalls: unknown[] = [];
  const rangeCalls: [number, number][] = [];
  const retryCalls: boolean[] = [];

  const pkQueue = [...(options?.pkResults ?? [])];
  const rangeQueue = [...(options?.rangeResults ?? [])];
  let currentMode: 'pk' | 'scan' = 'scan';

  const makeBuilder = () => {
    const resolveCurrent = async () => {
      if (currentMode === 'pk') {
        return pkQueue.shift() ?? { data: [], error: null };
      }
      return rangeQueue.shift() ?? { data: [], error: null };
    };

    const builder: Record<string, unknown> = {
      select: vi.fn((cols: string) => {
        selectCalls.push(cols);
        return builder;
      }),
      eq: vi.fn((col: string, val: unknown) => {
        eqCalls.push([col, val]);
        return builder;
      }),
      in: vi.fn((col: string, vals: unknown[]) => {
        currentMode = 'pk';
        inCalls.push([col, vals]);
        return builder;
      }),
      or: vi.fn((expr: unknown) => {
        orCalls.push(expr);
        return builder;
      }),
      ilike: vi.fn((col: string, val: unknown) => {
        ilikeCalls.push([col, val]);
        return builder;
      }),
      order: vi.fn(() => builder),
      range: vi.fn((from: number, to: number) => {
        currentMode = 'scan';
        rangeCalls.push([from, to]);
        return builder;
      }),
      retry: vi.fn((enabled: boolean) => {
        retryCalls.push(enabled);
        return resolveCurrent();
      }),
    };
    return builder;
  };

  const rpcRetry = vi.fn(async () => {
    if (typeof options?.rpcResult === 'function') {
      return options.rpcResult();
    }
    return (
      options?.rpcResult ?? {
        data: { categoryAvailable: true, truncated: false, products: [] },
        error: null,
      }
    );
  });

  const rpc = vi.fn(() => ({
    retry: rpcRetry,
  }));

  const client = {
    from: vi.fn((table: string) => {
      fromCalls.push(table);
      if (table === 'categories') {
        throw new Error('Unexpected categories fallback query');
      }
      currentMode = 'scan';
      return makeBuilder();
    }),
    rpc,
  };

  return {
    client,
    rpc,
    rpcRetry,
    fromCalls,
    selectCalls,
    eqCalls,
    inCalls,
    ilikeCalls,
    orCalls,
    rangeCalls,
    retryCalls,
  };
}

describe('getCachedBrandAuthorityInventory indexed unbounded read', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockHydrate.mockImplementation(
      async (_supabase, _merchantId, products) => products
    );
  });

  it('uses get_storefront_brand_authority_pool_v1 + PK .in() hydration without ilike, preserving RPC order and hydrated shape', async () => {
    const pNewest = makeProduct('p-newest', '2026-12-16T06:00:00Z');
    const pOlder = makeProduct('p-older', '2026-12-15T12:00:00Z');
    const pOutOfStock = {
      ...makeProduct('p-oos', '2026-12-16T05:00:00Z'),
      stock: 0,
      stock_quantity: 0,
      manage_stock: true,
    };

    const mock = createMockSupabase({
      rpcResult: {
        data: {
          categoryAvailable: true,
          truncated: false,
          products: [
            { id: pNewest.id },
            { id: pOutOfStock.id },
            { id: pOlder.id },
          ],
        },
        error: null,
      },
      // Return rows in reversed order from Postgres IN() to verify order preservation
      pkResults: [{ data: [pOlder, pOutOfStock, pNewest], error: null }],
    });
    mockCreateClient.mockReturnValue(mock.client);

    const result = await getCachedBrandAuthorityInventory(
      'merchant-1',
      'smartphones',
      googleEntry
    );

    expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
      'get_storefront_brand_authority_pool_v1',
      {
        p_merchant_id: 'merchant-1',
        p_category_slug: 'smartphones',
        p_brands: ['Google'],
        p_max_products: 300,
      }
    );
    expect(mock.ilikeCalls).toEqual([]);
    expect(mock.orCalls).toEqual([]);
    expect(mock.rangeCalls).toEqual([]);
    expect(mock.fromCalls).toEqual(['products']);
    expect(mock.selectCalls).toEqual([BRAND_AUTHORITY_PRODUCTS_SELECT]);
    expect(mock.eqCalls).toEqual([
      ['merchant_id', 'merchant-1'],
      ['status', 'active'],
    ]);
    expect(mock.inCalls).toEqual([
      ['id', [pNewest.id, pOutOfStock.id, pOlder.id]],
    ]);
    expect(mock.retryCalls).toEqual([false]);
    expect(mockHydrate).toHaveBeenCalledWith(mock.client, 'merchant-1', [
      pNewest,
      pOutOfStock,
      pOlder,
    ]);
    expect(result).toEqual({
      latestUpdatedAt: '2026-12-16T06:00:00Z',
      productCount: 2,
      productCountIsLowerBound: false,
      products: [pNewest, pOlder],
    });
  });

  it('passes all brand aliases to the RPC and hydrates via PK .in() without .or() ilike', async () => {
    const xiaomiPhone = makeProduct('p-x1', '2026-12-16T01:00:00Z', 'Redmi');
    const mock = createMockSupabase({
      rpcResult: {
        data: {
          categoryAvailable: true,
          truncated: false,
          products: [{ id: xiaomiPhone.id }],
        },
        error: null,
      },
      pkResults: [{ data: [xiaomiPhone], error: null }],
    });
    mockCreateClient.mockReturnValue(mock.client);

    const result = await getCachedBrandAuthorityInventory(
      'merchant-1',
      'smartphones',
      xiaomiEntry
    );

    expect(mock.rpc).toHaveBeenCalledWith(
      'get_storefront_brand_authority_pool_v1',
      expect.objectContaining({ p_brands: ['Xiaomi', 'Redmi'] })
    );
    expect(mock.orCalls).toEqual([]);
    expect(mock.ilikeCalls).toEqual([]);
    expect(result.products).toEqual([xiaomiPhone]);
  });

  it('returns empty inventory immediately without scanning products when pool is empty or category is unavailable', async () => {
    const emptyMock = createMockSupabase({
      rpcResult: {
        data: { categoryAvailable: true, truncated: false, products: [] },
        error: null,
      },
    });
    mockCreateClient.mockReturnValueOnce(emptyMock.client);

    await expect(
      getCachedBrandAuthorityInventory('merchant-1', 'smartphones', googleEntry)
    ).resolves.toEqual({
      latestUpdatedAt: null,
      productCount: 0,
      productCountIsLowerBound: false,
      products: [],
    });
    expect(emptyMock.fromCalls).toEqual([]);
    expect(mockHydrate).not.toHaveBeenCalled();

    const unavailableMock = createMockSupabase({
      rpcResult: {
        data: { categoryAvailable: false, truncated: false, products: [] },
        error: null,
      },
    });
    mockCreateClient.mockReturnValueOnce(unavailableMock.client);

    await expect(
      getCachedBrandAuthorityInventory('merchant-1', 'smartphones', googleEntry)
    ).resolves.toEqual({
      latestUpdatedAt: null,
      productCount: 0,
      productCountIsLowerBound: false,
      products: [],
    });
    expect(unavailableMock.fromCalls).toEqual([]);
    expect(mockHydrate).not.toHaveBeenCalled();
  });

  it('chunks PK .in() hydration at 100 IDs for pools up to 300 rows and preserves RPC order', async () => {
    const rpcIds = Array.from({ length: 120 }, (_, i) => ({
      id: `p-${i}`,
    }));
    const chunk1Rows = Array.from({ length: 100 }, (_, i) =>
      makeProduct(
        `p-${99 - i}`,
        `2026-12-16T00:${String(99 - i).padStart(2, '0')}:00Z`
      )
    );
    const chunk2Rows = Array.from({ length: 20 }, (_, i) =>
      makeProduct(
        `p-${119 - i}`,
        `2026-12-15T00:${String(19 - i).padStart(2, '0')}:00Z`
      )
    );

    const mock = createMockSupabase({
      rpcResult: {
        data: { categoryAvailable: true, truncated: false, products: rpcIds },
        error: null,
      },
      pkResults: [
        { data: chunk1Rows, error: null },
        { data: chunk2Rows, error: null },
      ],
    });
    mockCreateClient.mockReturnValue(mock.client);

    const result = await getCachedBrandAuthorityInventory(
      'merchant-1',
      'smartphones',
      googleEntry
    );

    expect(mock.inCalls).toHaveLength(2);
    expect(mock.inCalls[0]).toEqual([
      'id',
      Array.from({ length: 100 }, (_, i) => `p-${i}`),
    ]);
    expect(mock.inCalls[1]).toEqual([
      'id',
      Array.from({ length: 20 }, (_, i) => `p-${100 + i}`),
    ]);
    expect(mock.retryCalls).toEqual([false, false]);
    expect(result.productCount).toBe(120);
    expect(result.products.map((p) => p.id)).toEqual(
      Array.from({ length: 120 }, (_, i) => `p-${i}`)
    );
  });

  it('falls back to paginated scan when pool is truncated (> 300)', async () => {
    const scanRow = makeProduct('p-scan-1', '2026-12-16T06:00:00Z');
    const mock = createMockSupabase({
      rpcResult: {
        data: {
          categoryAvailable: true,
          truncated: true,
          products: Array.from({ length: 301 }, (_, i) => ({ id: `p-${i}` })),
        },
        error: null,
      },
      rangeResults: [{ data: [scanRow], error: null }],
    });
    mockCreateClient.mockReturnValue(mock.client);

    const result = await getCachedBrandAuthorityInventory(
      'merchant-1',
      'smartphones',
      googleEntry
    );

    expect(mock.rpc).toHaveBeenCalledTimes(1);
    expect(mock.inCalls).toEqual([]);
    expect(mock.ilikeCalls).toEqual([['brand', 'Google']]);
    expect(mock.rangeCalls).toEqual([[0, 99]]);
    expect(mock.retryCalls).toEqual([false]);
    expect(result.products).toEqual([scanRow]);
  });

  it.each([
    { code: 'PGRST202', label: 'PGRST202' },
    { code: '42883', label: '42883' },
  ])('falls back directly to paginated products scan without querying categories when RPC returns $label', async ({
    code,
  }) => {
    const scanRow = makeProduct('p-scan-fallback', '2026-12-16T06:00:00Z');
    const mock = createMockSupabase({
      rpcResult: {
        data: null,
        error: { code, message: 'missing function' },
      },
      rangeResults: [{ data: [scanRow], error: null }],
    });
    mockCreateClient.mockReturnValue(mock.client);

    const result = await getCachedBrandAuthorityInventory(
      'merchant-1',
      'smartphones',
      googleEntry
    );

    expect(mock.fromCalls).toEqual(['products']);
    expect(mock.ilikeCalls).toEqual([['brand', 'Google']]);
    expect(mock.rangeCalls).toEqual([[0, 99]]);
    expect(mock.retryCalls).toEqual([false]);
    expect(result.products).toEqual([scanRow]);
  });

  it('propagates non-missing RPC errors (57014) without falling back to full scan', async () => {
    const mock = createMockSupabase({
      rpcResult: {
        data: null,
        error: { code: '57014', message: 'statement timeout' },
      },
    });
    mockCreateClient.mockReturnValue(mock.client);

    await expect(
      getCachedBrandAuthorityInventory('merchant-1', 'smartphones', googleEntry)
    ).rejects.toMatchObject({ code: '57014' });
    expect(mock.fromCalls).toEqual([]);
  });

  it('tags unbounded cache entries with publicationTag, categories, and categories-<merchantId>', async () => {
    const mock = createMockSupabase({
      rpcResult: {
        data: { categoryAvailable: true, truncated: false, products: [] },
        error: null,
      },
    });
    mockCreateClient.mockReturnValue(mock.client);

    await getCachedBrandAuthorityInventory(
      'merchant-1',
      'smartphones',
      googleEntry
    );

    expect(vi.mocked(cacheLife)).toHaveBeenCalledWith('products');
    expect(vi.mocked(cacheTag)).toHaveBeenCalledWith(
      'products',
      'products-merchant-1',
      'categories',
      'categories-merchant-1',
      'merchant-id-merchant-1'
    );
  });

  it('excludes mismatched-category rows returned from PK hydration', async () => {
    const matching = makeProduct('p-match', '2026-12-16T06:00:00Z');
    const mismatched = {
      ...makeProduct('p-wrong-cat', '2026-12-16T07:00:00Z'),
      category: 'Laptops',
      categories: { id: 'cat-2', name: 'Laptops', slug: 'laptops' },
      product_categories: [
        { categories: { id: 'cat-2', name: 'Laptops', slug: 'laptops' } },
      ],
    };
    const mock = createMockSupabase({
      rpcResult: {
        data: {
          categoryAvailable: true,
          truncated: false,
          products: [{ id: mismatched.id }, { id: matching.id }],
        },
        error: null,
      },
      pkResults: [{ data: [mismatched, matching], error: null }],
    });
    mockCreateClient.mockReturnValue(mock.client);

    const result = await getCachedBrandAuthorityInventory(
      'merchant-1',
      'smartphones',
      googleEntry
    );

    expect(mockHydrate).toHaveBeenCalledWith(mock.client, 'merchant-1', [
      matching,
    ]);
    expect(result.products).toEqual([matching]);
  });
});
