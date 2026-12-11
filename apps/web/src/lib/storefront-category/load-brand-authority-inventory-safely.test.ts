import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExpectedBrandAuthorityInventoryRejectionError } from '@/lib/storefront-category/brand-authority-inventory-rejection';
import { getCachedBrandAuthorityInventory } from '@/lib/storefront-category/get-cached-brand-authority-inventory';
import {
  articleBrandAuthorityReadCooldown,
  loadBrandAuthorityInventorySafely,
} from './load-brand-authority-inventory-safely';

type GetCachedBrandAuthorityInventoryModule =
  typeof import('@/lib/storefront-category/get-cached-brand-authority-inventory');

vi.mock(
  '@/lib/storefront-category/get-cached-brand-authority-inventory',
  async (importOriginal) => {
    const actual =
      (await importOriginal()) as GetCachedBrandAuthorityInventoryModule;
    return {
      ...actual,
      getCachedBrandAuthorityInventory: vi.fn(),
      OPTIONAL_AUTHORITY_INVENTORY_MAX_PRODUCTS: 300,
    };
  }
);

const mockGet = vi.mocked(getCachedBrandAuthorityInventory);
const entry = { brandKey: 'apple' } as never;

describe('loadBrandAuthorityInventorySafely', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    articleBrandAuthorityReadCooldown.reset();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('returns the destination inventory on success without passing timeoutMs into the shared cache key', async () => {
    const inventory = {
      latestUpdatedAt: null,
      productCount: 5,
      productCountIsLowerBound: false,
      products: [],
    };
    mockGet.mockResolvedValue(inventory as never);
    await expect(
      loadBrandAuthorityInventorySafely({
        merchantId: 'merchant-1',
        categorySlug: 'smartphones',
        entry,
      })
    ).resolves.toEqual(inventory);
    expect(mockGet).toHaveBeenCalledWith('merchant-1', 'smartphones', entry, {
      maxProducts: 300,
    });
  });

  it('races the caller timeout quietly with cooldown and clears cooldown when warmup completes', async () => {
    vi.useFakeTimers();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let resolveLate: (
      value: Awaited<ReturnType<typeof getCachedBrandAuthorityInventory>>
    ) => void = () => {};
    mockGet.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveLate = resolve;
        })
    );
    const pending = loadBrandAuthorityInventorySafely({
      merchantId: 'merchant-1',
      categorySlug: 'smartphones',
      entry,
      timeoutMs: 10,
    });
    await vi.advanceTimersByTimeAsync(10);
    await expect(pending).resolves.toBeNull();
    expect(mockGet).toHaveBeenLastCalledWith(
      'merchant-1',
      'smartphones',
      entry,
      { maxProducts: 300 }
    );
    expect(warnSpy).not.toHaveBeenCalled();

    // Cooldown skips repeated reads inside the 30s window.
    await expect(
      loadBrandAuthorityInventorySafely({
        merchantId: 'merchant-1',
        categorySlug: 'smartphones',
        entry,
      })
    ).resolves.toBeNull();
    expect(mockGet).toHaveBeenCalledTimes(1);

    // Late warmup fulfillment clears cooldown for the next caller.
    const warmedInventory = {
      latestUpdatedAt: null,
      productCount: 5,
      productCountIsLowerBound: false,
      products: [],
    };
    resolveLate(warmedInventory);
    await vi.advanceTimersByTimeAsync(1);
    mockGet.mockResolvedValueOnce(warmedInventory as never);
    await expect(
      loadBrandAuthorityInventorySafely({
        merchantId: 'merchant-1',
        categorySlug: 'smartphones',
        entry,
      })
    ).resolves.toEqual(warmedInventory);
    expect(mockGet).toHaveBeenCalledTimes(2);
    warnSpy.mockRestore();
  });

  it('clears timeout cooldown when a slow read later rejects with an expected fail-closed verdict', async () => {
    vi.useFakeTimers();
    let rejectLate: (error: unknown) => void = () => {};
    mockGet.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectLate = reject;
        })
    );
    const first = loadBrandAuthorityInventorySafely({
      merchantId: 'merchant-1',
      categorySlug: 'smartphones',
      entry,
      timeoutMs: 10,
    });
    await vi.advanceTimersByTimeAsync(10);
    await expect(first).resolves.toBeNull();

    rejectLate(
      new ExpectedBrandAuthorityInventoryRejectionError('Category unavailable')
    );
    await vi.advanceTimersByTimeAsync(1);

    const recovered = {
      latestUpdatedAt: null,
      productCount: 3,
      productCountIsLowerBound: false,
      products: [],
    };
    mockGet.mockResolvedValueOnce(recovered as never);
    await expect(
      loadBrandAuthorityInventorySafely({
        merchantId: 'merchant-1',
        categorySlug: 'smartphones',
        entry,
      })
    ).resolves.toEqual(recovered);
    expect(mockGet).toHaveBeenCalledTimes(2);
  });

  it('handles late TimeoutError rejections cleanly without warning and respects cooldown', async () => {
    vi.useFakeTimers();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let rejectLate: (error: unknown) => void = () => {};
    mockGet.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectLate = reject;
        })
    );
    const pending = loadBrandAuthorityInventorySafely({
      merchantId: 'merchant-1',
      categorySlug: 'smartphones',
      entry,
      timeoutMs: 10,
    });
    await vi.advanceTimersByTimeAsync(10);
    await expect(pending).resolves.toBeNull();

    rejectLate(new DOMException('timed out', 'TimeoutError'));
    await Promise.resolve();
    expect(warnSpy).not.toHaveBeenCalled();

    await expect(
      loadBrandAuthorityInventorySafely({
        merchantId: 'merchant-1',
        categorySlug: 'smartphones',
        entry,
      })
    ).resolves.toBeNull();
    expect(mockGet).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(30_000);
    mockGet.mockResolvedValueOnce({
      latestUpdatedAt: null,
      productCount: 1,
      productCountIsLowerBound: false,
      products: [],
    } as never);
    await expect(
      loadBrandAuthorityInventorySafely({
        merchantId: 'merchant-1',
        categorySlug: 'smartphones',
        entry,
      })
    ).resolves.toMatchObject({ productCount: 1 });
    expect(mockGet).toHaveBeenCalledTimes(2);
    warnSpy.mockRestore();
  });

  it('warns at most once per 30s cooldown window on unexpected failures', async () => {
    vi.useFakeTimers();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockGet.mockRejectedValue(new Error('scan ceiling'));
    for (let i = 0; i < 4; i++) {
      await expect(
        loadBrandAuthorityInventorySafely({
          merchantId: 'merchant-1',
          categorySlug: 'smartphones',
          entry,
        })
      ).resolves.toBeNull();
    }
    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(30_000);
    await expect(
      loadBrandAuthorityInventorySafely({
        merchantId: 'merchant-1',
        categorySlug: 'smartphones',
        entry,
      })
    ).resolves.toBeNull();
    expect(mockGet).toHaveBeenCalledTimes(2);
    expect(warnSpy).toHaveBeenCalledTimes(2);
    warnSpy.mockRestore();
  });

  it('suppresses console.warn and skips cooldown on expected fail-closed verdicts', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockGet.mockRejectedValueOnce(
      new ExpectedBrandAuthorityInventoryRejectionError(
        'Brand authority category unavailable'
      )
    );
    await expect(
      loadBrandAuthorityInventorySafely({
        merchantId: 'merchant-1',
        categorySlug: 'smartphones',
        entry,
      })
    ).resolves.toBeNull();
    mockGet.mockResolvedValueOnce({
      latestUpdatedAt: null,
      productCount: 2,
      productCountIsLowerBound: false,
      products: [],
    } as never);
    await expect(
      loadBrandAuthorityInventorySafely({
        merchantId: 'merchant-1',
        categorySlug: 'smartphones',
        entry,
      })
    ).resolves.toMatchObject({ productCount: 2 });
    expect(warnSpy).not.toHaveBeenCalled();
    warnSpy.mockRestore();
  });
});
