import { describe, expect, it, vi } from 'vitest';
import {
  category,
  counts,
  getCacheLifeMock,
  getSignal,
  load,
  query,
  readCategoryWithCache,
  readInventory,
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
  ])('keeps category freshness on the storefront profile for the %ims policy', async (timeoutMs) => {
    await readInventory(timeoutMs);
    expect(getCacheLifeMock()).toHaveBeenCalledWith('storefront-page');
    category.mockResolvedValueOnce(null);
    await expect(readInventory(timeoutMs)).rejects.toThrow(
      'category unavailable'
    );
    expect(query.range).toHaveBeenCalledTimes(1);
  });
  it('bounds the query before hydration and shares destination category, stock and parent scope', async () => {
    expect((await load()).products).toEqual(rows);
    expect(query.range).toHaveBeenCalledExactlyOnceWith(0, 300);
    expect(query.select).toHaveBeenCalledWith(expect.any(String));
    const select = query.select.mock.calls[0][0] as string;
    expect(select).not.toMatch(/description|images/);
    expect(query.eq).toHaveBeenCalledWith('merchant_id', 'merchant-1');
    expect(query.eq).toHaveBeenCalledWith('status', 'active');
    expect(query.or).toHaveBeenCalledWith(
      'and(is_parent.eq.true,brand.ilike.Apple),and(parent_product_id.is.null,brand.ilike.Apple),and(is_parent.eq.true,brand.ilike.iPhone),and(parent_product_id.is.null,brand.ilike.iPhone)'
    );
    expect(getSignal()).toBeInstanceOf(AbortSignal);
  });
  it('retains specs and update metadata promised by the shared inventory result', async () => {
    const row = {
      ...rows[0],
      updated_at: '2026-10-27T12:00:00Z',
      product_key_specs: { chipset: 'A18' },
    };
    query.range.mockResolvedValueOnce({ data: [row], count: 1, error: null });
    const result = await load();
    expect(result.latestUpdatedAt).toBe(row.updated_at);
    expect(result.products[0].product_key_specs).toEqual(row.product_key_specs);
    const select = query.select.mock.calls[0][0] as string;
    expect(select).toContain('updated_at');
    expect(select).toContain('product_key_specs (');
  });
  it('uses one joined read for PDPs and still applies category, stock and overflow checks', async () => {
    query.range.mockReturnValue(query);
    const joined = (items: unknown[]) => ({
      data: {
        id: 'c-1',
        name: 'Smartphones',
        is_active: true,
        shop: { items },
      },
      error: null,
    });
    query.maybeSingle
      .mockResolvedValueOnce(
        joined([
          ...rows,
          { ...rows[0], category: 'Laptops' },
          { ...rows[0], stock: 0 },
        ])
      )
      .mockResolvedValueOnce(
        joined(Array.from({ length: 301 }, () => serializedRow))
      )
      .mockResolvedValueOnce({ data: null, error: null });
    expect((await readInventory(1000, true)).products).toEqual(rows);
    await expect(readInventory(1000, true)).rejects.toThrow(
      'complete-pool budget'
    );
    await expect(readInventory(1000, true)).rejects.toThrow(
      'category unavailable'
    );
    expect(category).not.toHaveBeenCalled();
    expect(counts).not.toHaveBeenCalled();
  });
  it('aborts a slow joined read without starting late stock hydration', async () => {
    vi.useFakeTimers();
    query.range.mockReturnValue(query);
    const pending = Promise.withResolvers<unknown>();
    query.maybeSingle.mockReturnValue(pending.promise);
    const result = expect(readInventory(1000, true)).rejects.toThrow(
      'timed out'
    );
    await vi.advanceTimersByTimeAsync(1000);
    await result;
    expect(getSignal()?.aborted).toBe(true);
    pending.resolve({
      data: {
        id: 'c-1',
        name: 'Phones',
        is_active: true,
        shop: { items: [serializedRow] },
      },
      error: null,
    });
    await vi.runAllTimersAsync();
    expect(counts).not.toHaveBeenCalled();
  });
  it('rejects oversized pool (301 rows) without hydration or count query', async () => {
    query.range.mockResolvedValueOnce({
      data: Array.from({ length: 301 }, (_, i) => ({
        ...serializedRow,
        id: `p-${i}`,
      })),
      error: null,
    });
    await expect(load()).rejects.toThrow('complete-pool budget');
    expect(counts).not.toHaveBeenCalled();
  });
  it('accepts a complete pool exactly at the ceiling, large merchant brand pools (155 and 197), and an empty pool', async () => {
    for (const poolSize of [155, 197, 300]) {
      const products = Array.from({ length: poolSize }, (_, i) => ({
        ...rows[0],
        id: `p-${i}`,
      }));
      query.range.mockResolvedValueOnce({
        data: products,
        count: poolSize,
        error: null,
      });
      expect((await load()).products).toHaveLength(poolSize);
    }
    query.range.mockResolvedValueOnce({ data: [], count: 0, error: null });
    expect((await load()).products).toEqual([]);
  });
  it('does not hydrate an oversized complete pool or issue a second page', async () => {
    query.range.mockResolvedValueOnce({
      data: Array.from({ length: 301 }, () => serializedRow),
      count: 301,
      error: null,
    });
    await expect(load()).rejects.toThrow('complete-pool budget');
    expect(query.range).toHaveBeenCalledTimes(1);
    expect(counts).not.toHaveBeenCalled();
  });
  it('does not query inventory for inactive categories', async () => {
    category.mockResolvedValueOnce(null);
    await expect(load()).rejects.toThrow('category unavailable');
    expect(query.range).not.toHaveBeenCalled();
  });
  it('aborts the total deadline and starts no late product read after category resolution', async () => {
    vi.useFakeTimers();
    let resolveCategory: (value: unknown) => void = () => {};
    category.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveCategory = resolve;
        })
    );
    const result = expect(load()).rejects.toThrow('timed out');
    await vi.advanceTimersByTimeAsync(1000);
    await result;
    expect(getSignal()?.aborted).toBe(true);
    resolveCategory({ id: 'c-1' });
    await vi.advanceTimersByTimeAsync(1);
    expect(query.range).not.toHaveBeenCalled();
  });
  it('aborts during product fetch and prevents late hydration', async () => {
    vi.useFakeTimers();
    let resolveRows: (value: unknown) => void = () => {};
    query.range.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRows = resolve;
        })
    );
    const result = expect(load()).rejects.toThrow('timed out');
    await vi.advanceTimersByTimeAsync(1000);
    await result;
    expect(getSignal()?.aborted).toBe(true);
    resolveRows({ data: [serializedRow], count: 1, error: null });
    await vi.advanceTimersByTimeAsync(1);
    expect(counts).not.toHaveBeenCalled();
  });
  it('aborts hydration with the same client signal and rejects late results', async () => {
    vi.useFakeTimers();
    query.range.mockResolvedValueOnce({
      data: [serializedRow],
      error: null,
    });
    counts.mockImplementationOnce(() => new Promise(() => {}));
    const result = expect(load()).rejects.toThrow('timed out');
    await vi.advanceTimersByTimeAsync(1000);
    await result;
    expect(counts).toHaveBeenCalledTimes(1);
    expect(getSignal()?.aborted).toBe(true);
  });
  it('propagates database errors without returning a partial pool', async () => {
    query.range.mockResolvedValueOnce({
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
    category.mockResolvedValueOnce(null);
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

    query.range.mockResolvedValueOnce({
      data: Array.from({ length: 301 }, () => rows[0]),
      count: 301,
      error: null,
    });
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
  it('scopes category read caching to merchant categories', async () => {
    category.mockResolvedValueOnce({ id: 'cat-1', name: 'Smartphones' });
    const result = await readCategoryWithCache(
      'merchant-1',
      'smartphones',
      1000
    );
    expect(result).toEqual({ id: 'cat-1', name: 'Smartphones' });
    expect(getCacheLifeMock()).toHaveBeenCalledWith('storefront-page');
  });
});
