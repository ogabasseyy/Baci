import { describe, expect, it, vi } from 'vitest';
import { buildMerchantPublicationDataCacheTags } from '@/lib/merchant-publication-data-cache-tags';
import {
  counts,
  getCacheLifeMock,
  getCacheTagMock,
  getSignal,
  load,
  poolResponse,
  query,
  readInventory,
  readPool,
  rows,
  setupBrandInventoryTest,
} from './brand-authority-inventory-budget.test-support';
import {
  ExpectedBrandAuthorityInventoryRejectionError,
  isExpectedBrandAuthorityInventoryRejection,
} from './brand-authority-inventory-rejection';

const serializedRow = {
  ...rows[0],
  inventory_tracking_policy: 'serialized_strict',
};

describe('shared brand inventory work budget', () => {
  setupBrandInventoryTest();
  it.each([
    1000, 3000,
  ])('expires both available and unavailable pools on category or publication changes for the %ims policy', async (timeoutMs) => {
    await readInventory(timeoutMs);
    expect(getCacheLifeMock()).toHaveBeenCalledWith('storefront-page');
    readPool.mockResolvedValueOnce({ data: null, error: null });
    await expect(readInventory(timeoutMs)).rejects.toThrow(
      'category unavailable'
    );
    expect(readPool).toHaveBeenCalledTimes(2);
    const tags = [
      'products',
      'products-merchant-1',
      'categories',
      'categories-merchant-1',
      'merchant-id-merchant-1',
    ];
    expect(vi.mocked(getCacheTagMock()).mock.calls).toEqual([tags, tags]);
  });

  it('uses the same merchant ID for cache invalidation and gateway filters', async () => {
    const merchantId = ' merchant-1 ';
    const publicationTags = buildMerchantPublicationDataCacheTags({
      merchantId,
      canonicalMerchantSlug: null,
      identifiers: [],
    });

    await readInventory(1000, merchantId);

    const cacheTags = vi.mocked(getCacheTagMock()).mock.calls.flat();
    expect(cacheTags).toContain('products-merchant-1');
    expect(cacheTags).toContain('categories-merchant-1');
    expect(cacheTags.filter((tag) => publicationTags.includes(tag))).toEqual([
      'merchant-id-merchant-1',
    ]);
    expect(query.eq).toHaveBeenCalledWith('merchant_id', 'merchant-1');
    expect(query.eq).toHaveBeenCalledWith(
      'store.pool.merchant_id',
      'merchant-1'
    );
  });

  it.each([
    { merchantId: ' ', reason: 'blank', error: 'Invalid merchant ID' },
    {
      merchantId: 'é'.repeat(128),
      reason: 'too large for a cache tag',
      error: 'Merchant ID exceeds the publication cache tag limit',
    },
  ])('rejects a merchant ID that is $reason before caching or querying', async ({
    merchantId,
    error,
  }) => {
    await expect(readInventory(1000, merchantId)).rejects.toThrow(error);
    expect(getCacheTagMock()).not.toHaveBeenCalled();
    expect(readPool).not.toHaveBeenCalled();
  });
  it('bounds the query before hydration and shares destination category, stock and parent scope', async () => {
    expect((await load()).products).toEqual(rows);
    expect(query.range).toHaveBeenCalledExactlyOnceWith(0, 300, {
      referencedTable: 'store.pool',
    });
    expect(query.select).toHaveBeenCalledWith(expect.any(String));
    const select = query.select.mock.calls[0][0] as string;
    expect(select).not.toMatch(/description|images/);
    expect(query.eq).toHaveBeenCalledWith('merchant_id', 'merchant-1');
    expect(query.eq).toHaveBeenCalledWith('store.pool.status', 'active');
    expect(query.or).toHaveBeenCalledWith(
      'and(is_parent.eq.true,brand.ilike.Apple),and(parent_product_id.is.null,brand.ilike.Apple),and(is_parent.eq.true,brand.ilike.iPhone),and(parent_product_id.is.null,brand.ilike.iPhone)',
      { referencedTable: 'store.pool' }
    );
    expect(getSignal()).toBeInstanceOf(AbortSignal);
  });
  it('retains specs and update metadata promised by the shared inventory result', async () => {
    const row = {
      ...rows[0],
      updated_at: '2026-10-27T12:00:00Z',
      product_key_specs: { chipset: 'A18' },
    };
    readPool.mockResolvedValueOnce(poolResponse([row]));
    const result = await load();
    expect(result.latestUpdatedAt).toBe(row.updated_at);
    expect(result.products[0].product_key_specs).toEqual(row.product_key_specs);
    const select = query.select.mock.calls[0][0] as string;
    expect(select).toContain('updated_at');
    expect(select).toContain('product_key_specs (');
  });
  it('rejects oversized pool (301 rows) without hydration or count query', async () => {
    readPool.mockResolvedValueOnce(
      poolResponse(
        Array.from({ length: 301 }, (_, i) => ({
          ...serializedRow,
          id: `p-${i}`,
        }))
      )
    );
    await expect(load()).rejects.toThrow('complete-pool budget');
    expect(counts).not.toHaveBeenCalled();
  });
  it('accepts a complete pool exactly at the ceiling, large merchant brand pools (155 and 197), and an empty pool', async () => {
    for (const poolSize of [155, 197, 300]) {
      const products = Array.from({ length: poolSize }, (_, i) => ({
        ...rows[0],
        id: `p-${i}`,
      }));
      readPool.mockResolvedValueOnce(poolResponse(products));
      expect((await load()).products).toHaveLength(poolSize);
    }
    readPool.mockResolvedValueOnce(poolResponse([]));
    expect((await load()).products).toEqual([]);
  });
  it('does not hydrate an oversized complete pool or issue a second page', async () => {
    readPool.mockResolvedValueOnce(
      poolResponse(Array.from({ length: 301 }, () => serializedRow))
    );
    await expect(load()).rejects.toThrow('complete-pool budget');
    expect(query.range).toHaveBeenCalledTimes(1);
    expect(counts).not.toHaveBeenCalled();
  });
  it('rejects a category whose merchant is unavailable to anonymous reads', async () => {
    readPool.mockResolvedValueOnce({ data: { store: null }, error: null });
    await expect(load()).rejects.toThrow('category unavailable');
    expect(counts).not.toHaveBeenCalled();
  });
  it('aborts a stalled category pool and prevents late hydration', async () => {
    vi.useFakeTimers();
    let resolveRows: (value: unknown) => void = () => {};
    readPool.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRows = resolve;
        })
    );
    const result = expect(load()).rejects.toThrow('timed out');
    await vi.advanceTimersByTimeAsync(1000);
    await result;
    expect(getSignal()?.aborted).toBe(true);
    resolveRows(poolResponse([serializedRow]));
    await vi.advanceTimersByTimeAsync(1);
    expect(counts).not.toHaveBeenCalled();
  });
  it('aborts hydration with the same client signal and rejects late results', async () => {
    vi.useFakeTimers();
    readPool.mockResolvedValueOnce(poolResponse([serializedRow]));
    counts.mockImplementationOnce(() => new Promise(() => {}));
    const result = expect(load()).rejects.toThrow('timed out');
    await vi.advanceTimersByTimeAsync(1000);
    await result;
    expect(counts).toHaveBeenCalledTimes(1);
    expect(getSignal()?.aborted).toBe(true);
  });
  it('propagates database errors without returning a partial pool', async () => {
    readPool.mockResolvedValueOnce({
      data: null,
      error: new Error('db error'),
    });
    await expect(load()).rejects.toThrow('db error');
    expect(counts).not.toHaveBeenCalled();
  });
  it('identifies expected fail-closed rejection errors', () => {
    const error = new ExpectedBrandAuthorityInventoryRejectionError(
      'Category unavailable'
    );
    expect(error.isExpectedRejection).toBe(true);
    expect(isExpectedBrandAuthorityInventoryRejection(error)).toBe(true);
    expect(
      isExpectedBrandAuthorityInventoryRejection({
        isExpectedRejection: true,
      })
    ).toBe(true);
    expect(
      isExpectedBrandAuthorityInventoryRejection(new Error('db error'))
    ).toBe(false);
    expect(isExpectedBrandAuthorityInventoryRejection(null)).toBe(false);
    expect(isExpectedBrandAuthorityInventoryRejection(undefined)).toBe(false);
  });
  it('throws ExpectedBrandAuthorityInventoryRejectionError for oversized pool and unavailable category', async () => {
    readPool.mockResolvedValueOnce({ data: null, error: null });
    let caught: unknown;
    try {
      await load();
    } catch (err) {
      caught = err;
    }
    expect(isExpectedBrandAuthorityInventoryRejection(caught)).toBe(true);
    expect(caught).toBeInstanceOf(
      ExpectedBrandAuthorityInventoryRejectionError
    );

    readPool.mockResolvedValueOnce(
      poolResponse(Array.from({ length: 301 }, () => rows[0]))
    );
    caught = undefined;
    try {
      await load();
    } catch (err) {
      caught = err;
    }
    expect(isExpectedBrandAuthorityInventoryRejection(caught)).toBe(true);
    expect(caught).toBeInstanceOf(
      ExpectedBrandAuthorityInventoryRejectionError
    );
  });
});
