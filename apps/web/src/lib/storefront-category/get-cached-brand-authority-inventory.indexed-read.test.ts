import { describe, expect, it } from 'vitest';
import {
  createMockIndexedReadSupabase,
  EXPECTED_PRODUCTS_SELECT,
  googleEntry,
  makeIndexedReadProduct,
  mockCreateClient,
  mockHydrate,
  readUnboundedInventory,
  setupIndexedReadTest,
  xiaomiEntry,
} from './get-cached-brand-authority-inventory.indexed-read.test-support';

describe('getCachedBrandAuthorityInventory indexed unbounded read', () => {
  setupIndexedReadTest();

  it('uses get_storefront_brand_authority_pool_v1 + PK .in() hydration without ilike, preserving RPC order and hydrated shape', async () => {
    const pNewest = makeIndexedReadProduct('p-newest', '2026-12-16T06:00:00Z');
    const pOlder = makeIndexedReadProduct('p-older', '2026-12-15T12:00:00Z');
    const pOutOfStock = {
      ...makeIndexedReadProduct('p-oos', '2026-12-16T05:00:00Z'),
      stock: 0,
      stock_quantity: 0,
      manage_stock: true,
    };

    const mock = createMockIndexedReadSupabase({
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

    const result = await readUnboundedInventory(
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
    expect(mock.selectCalls).toEqual([EXPECTED_PRODUCTS_SELECT]);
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
    const xiaomiPhone = makeIndexedReadProduct(
      'p-x1',
      '2026-12-16T01:00:00Z',
      'Redmi'
    );
    const mock = createMockIndexedReadSupabase({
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

    const result = await readUnboundedInventory(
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
    const emptyMock = createMockIndexedReadSupabase({
      rpcResult: {
        data: { categoryAvailable: true, truncated: false, products: [] },
        error: null,
      },
    });
    mockCreateClient.mockReturnValueOnce(emptyMock.client);

    await expect(
      readUnboundedInventory('merchant-1', 'smartphones', googleEntry)
    ).resolves.toEqual({
      latestUpdatedAt: null,
      productCount: 0,
      productCountIsLowerBound: false,
      products: [],
    });
    expect(emptyMock.fromCalls).toEqual([]);
    expect(mockHydrate).not.toHaveBeenCalled();

    const unavailableMock = createMockIndexedReadSupabase({
      rpcResult: {
        data: { categoryAvailable: false, truncated: false, products: [] },
        error: null,
      },
    });
    mockCreateClient.mockReturnValueOnce(unavailableMock.client);

    await expect(
      readUnboundedInventory('merchant-1', 'smartphones', googleEntry)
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
      makeIndexedReadProduct(
        `p-${99 - i}`,
        `2026-12-16T00:${String(99 - i).padStart(2, '0')}:00Z`
      )
    );
    const chunk2Rows = Array.from({ length: 20 }, (_, i) =>
      makeIndexedReadProduct(
        `p-${119 - i}`,
        `2026-12-15T00:${String(19 - i).padStart(2, '0')}:00Z`
      )
    );

    const mock = createMockIndexedReadSupabase({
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

    const result = await readUnboundedInventory(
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

  it('excludes mismatched-category rows returned from PK hydration', async () => {
    const matching = makeIndexedReadProduct('p-match', '2026-12-16T06:00:00Z');
    const mismatched = {
      ...makeIndexedReadProduct('p-wrong-cat', '2026-12-16T07:00:00Z'),
      category: 'Laptops',
      categories: { id: 'cat-2', name: 'Laptops', slug: 'laptops' },
      product_categories: [
        { categories: { id: 'cat-2', name: 'Laptops', slug: 'laptops' } },
      ],
    };
    const mock = createMockIndexedReadSupabase({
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

    const result = await readUnboundedInventory(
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
