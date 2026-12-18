import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Product } from '../types';
import { useHomeProductGridPagination } from './use-home-product-grid-pagination';

function makeProducts(count: number, startAt = 1): Product[] {
  return Array.from({ length: count }, (_, index) => {
    const n = startAt + index;
    return {
      id: `prod-${n}`,
      name: `Product ${n}`,
      price: '₦100,000',
      image: `/p${n}.jpg`,
      category: 'Smartphones',
    };
  });
}

describe('useHomeProductGridPagination', () => {
  it('expands locally without fetching when all products are already passed in props', () => {
    const fetchMoreProducts = vi.fn();
    const products = makeProducts(13);

    const { result } = renderHook(() =>
      useHomeProductGridPagination({
        products,
        previewCatalog: null,
        initialDisplayCount: 8,
        replayLoadMore: false,
        matchFallbackImageTier: false,
        fetchMoreProducts,
      })
    );

    expect(result.current.visibleProducts).toHaveLength(8);
    expect(result.current.hasMoreProducts).toBe(true);
    expect(result.current.effectiveTotalCount).toBe(13);

    act(() => {
      result.current.handleLoadMore();
    });

    expect(fetchMoreProducts).not.toHaveBeenCalled();
    expect(result.current.visibleProducts).toHaveLength(13);
    expect(result.current.hasMoreProducts).toBe(false);
  });

  it('fetches remaining products when Load More is pressed on an 8-item trimmed feed', async () => {
    const initial8 = makeProducts(8, 1);
    const full16 = makeProducts(16, 1);
    const fetchMoreProducts = vi.fn().mockResolvedValue(full16);

    const { result } = renderHook(() =>
      useHomeProductGridPagination({
        products: initial8,
        previewCatalog: null,
        totalProductCount: 16,
        merchantId: '11111111-1111-4111-8111-111111111111',
        storeSlug: 'ogabassey',
        initialDisplayCount: 8,
        replayLoadMore: false,
        matchFallbackImageTier: true,
        fetchMoreProducts,
      })
    );

    expect(result.current.visibleProducts).toHaveLength(8);
    expect(result.current.effectiveTotalCount).toBe(16);
    expect(result.current.hasMoreProducts).toBe(true);

    await act(async () => {
      result.current.handleLoadMore();
      await Promise.resolve();
    });

    expect(fetchMoreProducts).toHaveBeenCalledOnce();
    expect(result.current.visibleProducts).toHaveLength(16);
    expect(result.current.hasMoreProducts).toBe(false);
  });

  it('automatically fetches on mount when replayLoadMore is true for a trimmed feed', async () => {
    const initial8 = makeProducts(8, 1);
    const full12 = makeProducts(12, 1);
    const fetchMoreProducts = vi.fn().mockResolvedValue(full12);

    const { result, rerender } = renderHook(
      ({ currency }) =>
        useHomeProductGridPagination({
          products: initial8,
          previewCatalog: null,
          totalProductCount: 12,
          storeSlug: 'ogabassey',
          currency,
          initialDisplayCount: 8,
          replayLoadMore: true,
          matchFallbackImageTier: true,
          fetchMoreProducts,
        }),
      {
        initialProps: {
          currency: { code: 'NGN', symbol: '₦', locale: 'en-NG' },
        },
      }
    );

    // Re-rendering with a fresh object literal with equal currency values must
    // not abort or duplicate the in-flight replay fetch.
    rerender({ currency: { code: 'NGN', symbol: '₦', locale: 'en-NG' } });

    await act(async () => {
      await Promise.resolve();
    });

    expect(fetchMoreProducts).toHaveBeenCalledOnce();
    expect(result.current.visibleProducts).toHaveLength(12);
    expect(result.current.hasMoreProducts).toBe(false);
  });

  it('restores Load More affordance on transient fetch failure so the shopper can retry', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const initial8 = makeProducts(8, 1);
    const fetchMoreProducts = vi
      .fn()
      .mockRejectedValueOnce(new Error('network error'))
      .mockResolvedValueOnce(makeProducts(12, 1));

    const { result } = renderHook(() =>
      useHomeProductGridPagination({
        products: initial8,
        previewCatalog: null,
        totalProductCount: 12,
        storeSlug: 'ogabassey',
        initialDisplayCount: 8,
        replayLoadMore: false,
        matchFallbackImageTier: false,
        fetchMoreProducts,
      })
    );

    await act(async () => {
      result.current.handleLoadMore();
      await Promise.resolve();
    });

    expect(result.current.visibleProducts).toHaveLength(8);
    expect(result.current.hasMoreProducts).toBe(true);
    expect(result.current.loadError).toBe(
      'Unable to load more products. Please try again.'
    );

    await act(async () => {
      result.current.handleLoadMore();
      await Promise.resolve();
    });

    expect(result.current.visibleProducts).toHaveLength(12);
    expect(result.current.hasMoreProducts).toBe(false);
    expect(result.current.loadError).toBeNull();
    consoleSpy.mockRestore();
  });

  it('surfaces loadError and allows retrying after a failed replayLoadMore mount fetch', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const initial8 = makeProducts(8, 1);
    const fetchMoreProducts = vi
      .fn()
      .mockRejectedValueOnce(new Error('replay failed'))
      .mockResolvedValueOnce(makeProducts(12, 1));

    const { result } = renderHook(() =>
      useHomeProductGridPagination({
        products: initial8,
        previewCatalog: null,
        totalProductCount: 12,
        storeSlug: 'ogabassey',
        initialDisplayCount: 8,
        replayLoadMore: true,
        matchFallbackImageTier: true,
        fetchMoreProducts,
      })
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.visibleProducts).toHaveLength(8);
    expect(result.current.hasMoreProducts).toBe(true);
    expect(result.current.loadError).toBe(
      'Unable to load more products. Please try again.'
    );

    await act(async () => {
      result.current.handleLoadMore();
      await Promise.resolve();
    });

    expect(result.current.visibleProducts).toHaveLength(12);
    expect(result.current.loadError).toBeNull();
    consoleSpy.mockRestore();
  });

  it('caps effectiveTotalCount to local products when neither merchantId nor storeSlug is set', () => {
    const { result } = renderHook(() =>
      useHomeProductGridPagination({
        products: makeProducts(8, 1),
        previewCatalog: null,
        totalProductCount: 24,
        initialDisplayCount: 8,
        replayLoadMore: false,
        matchFallbackImageTier: false,
      })
    );

    expect(result.current.effectiveTotalCount).toBe(8);
    expect(result.current.hasMoreProducts).toBe(false);
  });

  it('aborts an in-flight click Load More request when unmounted', () => {
    const initial8 = makeProducts(8, 1);
    let capturedSignal: AbortSignal | undefined;
    const fetchMoreProducts = vi.fn(({ signal }: { signal?: AbortSignal }) => {
      capturedSignal = signal;
      return new Promise<Product[]>(() => undefined);
    });

    const { result, unmount } = renderHook(() =>
      useHomeProductGridPagination({
        products: initial8,
        previewCatalog: null,
        totalProductCount: 16,
        storeSlug: 'ogabassey',
        initialDisplayCount: 8,
        replayLoadMore: false,
        matchFallbackImageTier: false,
        fetchMoreProducts,
      })
    );

    act(() => {
      result.current.handleLoadMore();
    });

    expect(capturedSignal?.aborted).toBe(false);
    unmount();
    expect(capturedSignal?.aborted).toBe(true);
  });

  it('aborts and ignores in-flight Load More when products or merchant source changes', async () => {
    const merchantAInitial8 = makeProducts(8, 1);
    const merchantBInitial8 = makeProducts(8, 101);
    let resolveStale!: (value: Product[]) => void;
    let firstSignal: AbortSignal | undefined;
    const fetchMoreProducts = vi
      .fn()
      .mockImplementationOnce(({ signal }: { signal?: AbortSignal }) => {
        firstSignal = signal;
        return new Promise<Product[]>((resolve) => {
          resolveStale = resolve;
        });
      })
      .mockResolvedValueOnce(makeProducts(12, 101));

    const { result, rerender } = renderHook(
      ({ products, merchantId }) =>
        useHomeProductGridPagination({
          products,
          previewCatalog: null,
          totalProductCount: 12,
          merchantId,
          storeSlug: 'ogabassey',
          initialDisplayCount: 8,
          replayLoadMore: false,
          matchFallbackImageTier: false,
          fetchMoreProducts,
        }),
      {
        initialProps: {
          products: merchantAInitial8,
          merchantId: 'merchant-a',
        },
      }
    );

    act(() => {
      result.current.handleLoadMore();
    });
    expect(firstSignal?.aborted).toBe(false);

    rerender({ products: merchantBInitial8, merchantId: 'merchant-b' });
    expect(firstSignal?.aborted).toBe(true);

    // Even if the stale promise resolves after cancellation, it must not install Merchant A products
    await act(async () => {
      resolveStale(makeProducts(12, 1));
      await Promise.resolve();
    });
    expect(result.current.visibleProducts[0]?.id).toBe('prod-101');
    expect(result.current.visibleProducts).toHaveLength(8);

    // New storefront must be able to trigger Load More cleanly
    await act(async () => {
      result.current.handleLoadMore();
      await Promise.resolve();
    });
    expect(result.current.visibleProducts).toHaveLength(12);
    expect(result.current.visibleProducts[0]?.id).toBe('prod-101');
  });
});
