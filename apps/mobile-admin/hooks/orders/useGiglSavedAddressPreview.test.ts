// @vitest-environment jsdom

import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useGiglSavedAddressPreview } from './useGiglSavedAddressPreview';

const mocks = vi.hoisted(() => ({
  options: vi.fn(),
  query: vi.fn(),
  refetch: vi.fn(),
}));
vi.mock('@tanstack/react-query', () => ({ useQuery: mocks.query }));
vi.mock('@/lib/order-gigl-preview-cache', () => ({
  orderGiglPreviewQueryOptions: mocks.options,
}));

const params = {
  orderId: 'order-1',
  cacheScope: 'merchant-1:user-1',
  receiver: {
    address: 'Plot 14',
    city: 'Ikeja',
    state: 'Lagos',
    phone: '08012345678',
  },
};

describe('useGiglSavedAddressPreview', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.query.mockReturnValue({ isFetching: false, refetch: mocks.refetch });
  });

  it('keeps a valid estimate available and refreshes in the same cache scope', () => {
    const quote = { expiresAt: '2099-01-01T00:00:00Z' };
    mocks.query.mockReturnValue({
      data: { quote },
      isFetching: false,
      refetch: mocks.refetch,
    });
    const { result } = renderHook(() => useGiglSavedAddressPreview(params));

    expect(mocks.options).toHaveBeenCalledWith(params);
    expect(result.current.quote).toBe(quote);
    result.current.refresh();
    expect(mocks.refetch).toHaveBeenCalledWith({
      cancelRefetch: false,
      throwOnError: false,
    });
  });

  it('disables the request without a destination and hides expired quotes', () => {
    const missing = renderHook(() =>
      useGiglSavedAddressPreview({ ...params, receiver: undefined })
    );
    expect(mocks.options).toHaveBeenCalledWith(null);
    expect(missing.result.current.quote).toBeUndefined();

    mocks.query.mockReturnValue({
      data: { quote: { expiresAt: '2000-01-01T00:00:00Z' } },
      isFetching: true,
      isRefetchError: true,
      refetch: mocks.refetch,
    });
    const expired = renderHook(() => useGiglSavedAddressPreview(params));
    expect(expired.result.current.quote).toBeUndefined();
    expect(expired.result.current.isLoading).toBe(true);
    expect(expired.result.current.refreshFailed).toBe(true);
  });
});
