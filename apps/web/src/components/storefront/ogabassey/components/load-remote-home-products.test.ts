import { describe, expect, it, vi } from 'vitest';
import type { Product } from '../types';
import { loadRemoteHomeProducts } from './load-remote-home-products';

const makeProduct = (id: string): Product => ({
  id,
  name: `Product ${id}`,
  price: '₦10,000',
  image: `/${id}.jpg`,
  category: 'Smartphones',
});

describe('loadRemoteHomeProducts', () => {
  it('merges fetched products in remainingProductIds order and computes exhaustion cleanly', async () => {
    const baseProducts = [makeProduct('1'), makeProduct('2')];
    const fetchMore = vi
      .fn()
      .mockResolvedValue([makeProduct('4'), makeProduct('3')]);
    const onSettled = vi.fn();

    await loadRemoteHomeProducts({
      baseProducts,
      configuredTotal: 4,
      fetchMore,
      homeSort: 'price-desc',
      isCancelled: () => false,
      merchantId: '11111111-1111-4111-8111-111111111111',
      nextCount: 4,
      onSettled,
      remainingProductIds: ['3', '4'],
      signal: new AbortController().signal,
      storeSlug: 'ogabassey',
    });

    expect(fetchMore).toHaveBeenCalledWith(
      expect.objectContaining({
        ids: ['3', '4'],
        sort: 'price-desc',
      })
    );
    expect(onSettled).toHaveBeenCalledWith({
      exhausted: false,
      merged: [
        makeProduct('1'),
        makeProduct('2'),
        makeProduct('3'),
        makeProduct('4'),
      ],
      nextDisplayCount: 4,
    });
  });

  it('ignores AbortError without settling an error state', async () => {
    const abortError = new Error('Aborted');
    abortError.name = 'AbortError';
    const onSettled = vi.fn();

    await loadRemoteHomeProducts({
      baseProducts: [makeProduct('1')],
      configuredTotal: 4,
      fetchMore: vi.fn().mockRejectedValue(abortError),
      isCancelled: () => false,
      nextCount: 4,
      onSettled,
      signal: new AbortController().signal,
    });

    expect(onSettled).not.toHaveBeenCalled();
  });

  it('settles with merged null on non-abort failures unless cancelled', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onSettled = vi.fn();

    await loadRemoteHomeProducts({
      baseProducts: [makeProduct('1')],
      configuredTotal: 4,
      fetchMore: vi.fn().mockRejectedValue(new Error('503')),
      isCancelled: () => false,
      nextCount: 4,
      onSettled,
      signal: new AbortController().signal,
    });

    expect(onSettled).toHaveBeenCalledWith({ exhausted: false, merged: null });
    consoleSpy.mockRestore();
  });
});
