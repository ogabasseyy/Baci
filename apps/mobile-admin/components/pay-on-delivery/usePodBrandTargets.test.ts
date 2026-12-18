// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  searchMobilePodTargets: vi.fn(),
}));

vi.mock('./pod-admin-api', () => ({
  searchMobilePodTargets: mocks.searchMobilePodTargets,
}));

import { usePodBrandTargets } from './usePodBrandTargets';

describe('usePodBrandTargets', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('skips fetching when merchantId is empty', () => {
    const { result } = renderHook(() => usePodBrandTargets(''));
    expect(result.current.brands).toEqual([]);
    expect(result.current.loadingBrands).toBe(false);
    expect(mocks.searchMobilePodTargets).not.toHaveBeenCalled();
  });

  it('loads brands on mount, handles error, and recovers on retryBrands', async () => {
    mocks.searchMobilePodTargets
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce([
        { id: 'brand-tecno', label: 'Tecno', subtitle: null, isActive: true },
      ]);

    const { result } = renderHook(() => usePodBrandTargets('merchant-1'));

    await waitFor(() => expect(result.current.brandLoadError).toBe(true));
    expect(result.current.brands).toEqual([]);

    act(() => {
      result.current.retryBrands();
    });

    await waitFor(() => expect(result.current.brands).toHaveLength(1));
    expect(result.current.brandLoadError).toBe(false);
    expect(result.current.brands[0]?.label).toBe('Tecno');
  });

  it('debounces brand search and ignores stale responses on merchant change', async () => {
    vi.useFakeTimers();
    let resolveFirst: ((items: unknown[]) => void) | undefined;
    mocks.searchMobilePodTargets.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        })
    );
    mocks.searchMobilePodTargets.mockResolvedValueOnce([
      { id: 'brand-vivo', label: 'Vivo', subtitle: null, isActive: true },
    ]);

    const { result, rerender } = renderHook(
      ({ merchantId }) => usePodBrandTargets(merchantId),
      { initialProps: { merchantId: 'merchant-1' } }
    );

    act(() => {
      result.current.setBrandSearch('tec');
    });
    expect(mocks.searchMobilePodTargets).toHaveBeenCalledTimes(1);

    rerender({ merchantId: 'merchant-2' });
    act(() => {
      vi.advanceTimersByTime(300);
    });

    await act(async () => {
      resolveFirst?.([
        { id: 'brand-stale', label: 'Stale', subtitle: null, isActive: true },
      ]);
      await Promise.resolve();
    });

    expect(result.current.brands).toEqual([
      { id: 'brand-vivo', label: 'Vivo', subtitle: null, isActive: true },
    ]);
  });
});
