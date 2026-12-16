import { describe, expect, it } from 'vitest';
import {
  createMockIndexedReadSupabase,
  getCacheLifeMock,
  getCacheTagMock,
  googleEntry,
  makeIndexedReadProduct,
  mockCreateClient,
  readUnboundedInventory,
  setupIndexedReadTest,
} from './get-cached-brand-authority-inventory.indexed-read.test-support';

describe('getCachedBrandAuthorityInventory indexed read fallbacks and cache tags', () => {
  setupIndexedReadTest();

  it('falls back to paginated scan when pool is truncated (> 300)', async () => {
    const scanRow = makeIndexedReadProduct('p-scan-1', '2026-12-16T06:00:00Z');
    const mock = createMockIndexedReadSupabase({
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

    const result = await readUnboundedInventory(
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
    const scanRow = makeIndexedReadProduct(
      'p-scan-fallback',
      '2026-12-16T06:00:00Z'
    );
    const mock = createMockIndexedReadSupabase({
      rpcResult: {
        data: null,
        error: { code, message: 'missing function' },
      },
      rangeResults: [{ data: [scanRow], error: null }],
    });
    mockCreateClient.mockReturnValue(mock.client);

    const result = await readUnboundedInventory(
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
    const mock = createMockIndexedReadSupabase({
      rpcResult: {
        data: null,
        error: { code: '57014', message: 'statement timeout' },
      },
    });
    mockCreateClient.mockReturnValue(mock.client);

    await expect(
      readUnboundedInventory('merchant-1', 'smartphones', googleEntry)
    ).rejects.toMatchObject({ code: '57014' });
    expect(mock.fromCalls).toEqual([]);
  });

  it('tags unbounded cache entries with publicationTag, categories, and categories-<merchantId>', async () => {
    const mock = createMockIndexedReadSupabase({
      rpcResult: {
        data: { categoryAvailable: true, truncated: false, products: [] },
        error: null,
      },
    });
    mockCreateClient.mockReturnValue(mock.client);

    await readUnboundedInventory('merchant-1', 'smartphones', googleEntry);

    expect(getCacheLifeMock()).toHaveBeenCalledWith('products');
    expect(getCacheTagMock()).toHaveBeenCalledWith(
      'products',
      'products-merchant-1',
      'categories',
      'categories-merchant-1',
      'merchant-id-merchant-1'
    );
  });
});
