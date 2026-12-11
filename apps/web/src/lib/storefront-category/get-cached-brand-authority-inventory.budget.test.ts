import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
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
  readRpc,
  rows,
  rpcMock,
  rpcPoolResponse,
  setupBrandInventoryTest,
} from './brand-authority-inventory-budget.test-support';
import {
  ExpectedBrandAuthorityInventoryRejectionError,
  isExpectedBrandAuthorityInventoryRejection,
} from './brand-authority-inventory-rejection';
import { BRAND_AUTHORITY_CACHE_TIMEOUT_MS } from './get-cached-brand-authority-inventory';

const source = readFileSync(
  join(
    dirname(fileURLToPath(import.meta.url)),
    'get-cached-brand-authority-inventory.ts'
  ),
  'utf8'
);

const serializedRow = {
  ...rows[0],
  inventory_tracking_policy: 'serialized_strict',
};

describe('shared brand inventory work budget', () => {
  setupBrandInventoryTest();

  it('removes timeoutMs from the use cache key, never uses AbortError inside use cache, and stays within 300 lines', () => {
    expect(source).toContain("'use cache';");
    expect(source).not.toContain("'use cache: remote';");
    expect(source.split(/\r?\n/).length).toBeLessThanOrEqual(300);
    const useCacheFnMatch = source.match(
      /async function readCachedBrandAuthorityInventory\(([\s\S]*?)\)\s*\{/
    );
    expect(useCacheFnMatch).not.toBeNull();
    expect(useCacheFnMatch?.[1]).not.toContain('timeoutMs');
    expect(useCacheFnMatch?.[1]).not.toContain('budget');
    expect(source).not.toMatch(/AbortError/);
    expect(BRAND_AUTHORITY_CACHE_TIMEOUT_MS).toBeGreaterThanOrEqual(3_000);
    expect(BRAND_AUTHORITY_CACHE_TIMEOUT_MS).toBeLessThanOrEqual(4_500);
  });

  it('expires both available and unavailable pools on category or publication changes with one shared cache policy', async () => {
    await readInventory();
    expect(getCacheLifeMock()).toHaveBeenCalledWith('storefront-page');
    readRpc.mockResolvedValueOnce(rpcPoolResponse([], false));
    await expect(readInventory()).rejects.toThrow('category unavailable');
    expect(readRpc).toHaveBeenCalledTimes(2);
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

    await readInventory(merchantId);

    const cacheTags = vi.mocked(getCacheTagMock()).mock.calls.flat();
    expect(cacheTags).toContain('products-merchant-1');
    expect(cacheTags).toContain('categories-merchant-1');
    expect(cacheTags.filter((tag) => publicationTags.includes(tag))).toEqual([
      'merchant-id-merchant-1',
    ]);
    expect(rpcMock).toHaveBeenCalledWith(
      'get_storefront_brand_authority_pool_v1',
      expect.objectContaining({ p_merchant_id: 'merchant-1' })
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
    await expect(readInventory(merchantId)).rejects.toThrow(error);
    expect(getCacheTagMock()).not.toHaveBeenCalled();
    expect(readRpc).not.toHaveBeenCalled();
    expect(readPool).not.toHaveBeenCalled();
  });

  it('bounds the fallback query before hydration and shares destination category, stock and parent scope', async () => {
    readRpc.mockResolvedValueOnce({
      data: null,
      error: { code: 'PGRST202', message: 'missing rpc' },
    });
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
      serialized_stock_hydrated: true,
    };
    readRpc.mockResolvedValueOnce(rpcPoolResponse([row]));
    const result = await load();
    expect(result.latestUpdatedAt).toBe(row.updated_at);
    expect(result.products[0].product_key_specs).toEqual(row.product_key_specs);
    expect(result.products[0]).not.toHaveProperty('serialized_stock_hydrated');
  });

  it('rejects oversized pool (301 rows) without hydration or count query', async () => {
    readRpc.mockResolvedValueOnce(
      rpcPoolResponse(
        Array.from({ length: 301 }, (_, i) => ({
          ...serializedRow,
          id: `p-${i}`,
        })),
        true,
        true
      )
    );
    await expect(load()).rejects.toThrow('complete-pool budget');
    expect(counts).not.toHaveBeenCalled();
  });

  it('rejects fail-closed when RPC sets truncated: true even with <= maxProducts rows', async () => {
    readRpc.mockResolvedValueOnce(rpcPoolResponse([serializedRow], true, true));
    await expect(load()).rejects.toThrow('complete-pool budget');
    expect(counts).not.toHaveBeenCalled();
  });

  it('accepts a complete pool exactly at the ceiling, large merchant brand pools (155 and 197), and an empty pool', async () => {
    for (const poolSize of [155, 197, 300]) {
      const products = Array.from({ length: poolSize }, (_, i) => ({
        ...rows[0],
        id: `p-${i}`,
        serialized_stock_hydrated: true,
      }));
      readRpc.mockResolvedValueOnce(rpcPoolResponse(products));
      expect((await load()).products).toHaveLength(poolSize);
    }
    readRpc.mockResolvedValueOnce(rpcPoolResponse([]));
    expect((await load()).products).toEqual([]);
  });

  it('does not hydrate an oversized complete pool or issue a second page in fallback mode', async () => {
    readRpc.mockResolvedValueOnce({
      data: null,
      error: { code: '42883', message: 'missing function' },
    });
    readPool.mockResolvedValueOnce(
      poolResponse(Array.from({ length: 301 }, () => serializedRow))
    );
    await expect(load()).rejects.toThrow('complete-pool budget');
    expect(query.range).toHaveBeenCalledTimes(1);
    expect(counts).not.toHaveBeenCalled();
  });

  it('rejects a category whose merchant is unavailable to anonymous reads', async () => {
    readRpc.mockResolvedValueOnce(rpcPoolResponse([], false));
    await expect(load()).rejects.toThrow('category unavailable');
    expect(counts).not.toHaveBeenCalled();
  });

  it('aborts a stalled category pool at the inner cache deadline with TimeoutError and prevents late hydration', async () => {
    vi.useFakeTimers();
    let resolveRows: (value: unknown) => void = () => {};
    readRpc.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRows = resolve;
        })
    );
    const pending = load();
    const result = expect(pending).rejects.toMatchObject({
      name: 'TimeoutError',
    });
    await vi.advanceTimersByTimeAsync(BRAND_AUTHORITY_CACHE_TIMEOUT_MS);
    await result;
    expect(getSignal()?.aborted).toBe(true);
    resolveRows(rpcPoolResponse([serializedRow]));
    await vi.advanceTimersByTimeAsync(1);
    expect(counts).not.toHaveBeenCalled();
  });

  it('aborts fallback hydration with the same inner client signal and rejects late results with TimeoutError', async () => {
    vi.useFakeTimers();
    readRpc.mockResolvedValueOnce({
      data: null,
      error: { code: 'PGRST202', message: 'missing rpc' },
    });
    readPool.mockResolvedValueOnce(poolResponse([serializedRow]));
    counts.mockImplementationOnce(() => new Promise(() => {}));
    const pending = load();
    const result = expect(pending).rejects.toMatchObject({
      name: 'TimeoutError',
    });
    await vi.advanceTimersByTimeAsync(BRAND_AUTHORITY_CACHE_TIMEOUT_MS);
    await result;
    expect(counts).toHaveBeenCalledTimes(1);
    expect(getSignal()?.aborted).toBe(true);
  });

  it('propagates database errors without returning a partial pool', async () => {
    readRpc.mockResolvedValueOnce({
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
    readRpc.mockResolvedValueOnce(rpcPoolResponse([], false));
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

    readRpc.mockResolvedValueOnce(
      rpcPoolResponse(
        Array.from({ length: 301 }, () => rows[0]),
        true,
        true
      )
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
