import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { SavingsGoal } from '@/lib/customer-savings';
import { SHORT_TIMEOUT, TimeoutError } from '@/lib/fetch-with-timeout';
import { useCheckoutSavings } from './use-checkout-savings';

const mockListSavingsGoals =
  jest.fn<(...args: unknown[]) => Promise<{ goals: SavingsGoal[] }>>();
const mockTrackError = jest.fn();

jest.mock('@/lib/customer-savings', () => ({
  listSavingsGoals: (...args: unknown[]) => mockListSavingsGoals(...args),
}));

jest.mock('@/services/analytics', () => ({
  trackError: (...args: unknown[]) => mockTrackError(...args),
}));

function createGoal(overrides: Partial<SavingsGoal> = {}): SavingsGoal {
  return {
    breakFeePercent: 3,
    contributionAmount: 20_000,
    contributionFrequency: 'daily',
    currentAmount: 150_000,
    id: 'goal-1',
    maturityDate: '2026-06-30',
    productId: 'product-1',
    sourceMode: 'manual',
    startDate: '2026-05-24',
    status: 'active',
    targetAmount: 800_000,
    title: 'iPhone 13 Pro Max',
    variantId: null,
    ...overrides,
  };
}

describe('useCheckoutSavings retry and failure classification', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockListSavingsGoals.mockResolvedValue({ goals: [createGoal()] });
  });

  it('surfaces non-retryable load failures with a category and retries on demand', async () => {
    mockListSavingsGoals
      .mockRejectedValueOnce(new Error('HTTP 422: Savings unavailable'))
      .mockResolvedValueOnce({ goals: [createGoal()] });
    const { result } = renderHook(() =>
      useCheckoutSavings({
        customerId: 'customer-1',
        isAuthenticated: true,
        items: [{ product_id: 'product-1', variant_id: null }],
        merchantId: 'merchant-1',
        merchantSlug: 'ogabassey',
      })
    );

    await waitFor(() =>
      expect(result.current.checkoutSavingsError).toBe(
        'HTTP 422: Savings unavailable'
      )
    );
    expect(mockListSavingsGoals).toHaveBeenCalledTimes(1);
    expect(mockTrackError).toHaveBeenCalledWith(
      'checkout_savings_goals_fetch',
      'HTTP 422: Savings unavailable',
      expect.objectContaining({
        error_category: 'http_client',
        error_retryable: false,
        merchant_slug: 'ogabassey',
        reload_attempt: 0,
        retry_count: 0,
      })
    );

    act(() => {
      result.current.reloadCheckoutSavings();
    });

    await waitFor(() => expect(result.current.savingsGoals).toHaveLength(1));
    expect(result.current.checkoutSavingsError).toBeNull();
  });

  it('auto-retries transient DNS failures without reporting an error', async () => {
    jest.useFakeTimers();
    try {
      mockListSavingsGoals
        .mockRejectedValueOnce(
          new Error(
            'fetch failed: java.net.UnknownHostException: Unable to resolve host "usebaci.com": No address associated with hostname'
          )
        )
        .mockResolvedValueOnce({ goals: [createGoal()] });
      const { result } = renderHook(() =>
        useCheckoutSavings({
          customerId: 'customer-1',
          isAuthenticated: true,
          items: [{ product_id: 'product-1', variant_id: null }],
          merchantId: 'merchant-1',
          merchantSlug: 'ogabassey',
        })
      );

      await act(async () => {
        await jest.advanceTimersByTimeAsync(1_500);
      });

      await waitFor(() => expect(result.current.savingsGoals).toHaveLength(1));
      expect(mockListSavingsGoals).toHaveBeenCalledTimes(2);
      expect(result.current.checkoutSavingsError).toBeNull();
      expect(mockTrackError).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('auto-retries a transport cancellation that the hook did not request', async () => {
    jest.useFakeTimers();
    try {
      mockListSavingsGoals
        .mockRejectedValueOnce(
          new Error('fetch failed: Fetch request has been canceled')
        )
        .mockResolvedValueOnce({ goals: [createGoal()] });
      const { result } = renderHook(() =>
        useCheckoutSavings({
          customerId: 'customer-1',
          isAuthenticated: true,
          items: [{ product_id: 'product-1', variant_id: null }],
          merchantId: 'merchant-1',
          merchantSlug: 'ogabassey',
        })
      );

      await act(async () => {
        await jest.advanceTimersByTimeAsync(1_500);
      });

      await waitFor(() => expect(result.current.savingsGoals).toHaveLength(1));
      expect(mockListSavingsGoals).toHaveBeenCalledTimes(2);
      expect(result.current.checkoutSavingsError).toBeNull();
      expect(mockTrackError).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('fails fast after 1 retry on stalled timeout errors with SHORT_TIMEOUT', async () => {
    jest.useFakeTimers();
    try {
      mockListSavingsGoals.mockRejectedValue(new TimeoutError(SHORT_TIMEOUT));
      const { result } = renderHook(() =>
        useCheckoutSavings({
          customerId: 'customer-1',
          isAuthenticated: true,
          items: [{ product_id: 'product-1', variant_id: null }],
          merchantId: 'merchant-1',
          merchantSlug: 'ogabassey',
        })
      );

      await act(async () => {
        await jest.advanceTimersByTimeAsync(1_500);
      });

      await waitFor(() =>
        expect(result.current.checkoutSavingsError).toBe(
          'Request timed out after 10000ms'
        )
      );
      expect(mockListSavingsGoals).toHaveBeenCalledTimes(2);
      expect(mockListSavingsGoals).toHaveBeenNthCalledWith(1, {
        merchantId: 'merchant-1',
        merchantSlug: 'ogabassey',
        signal: expect.any(AbortSignal),
        timeoutMs: SHORT_TIMEOUT,
      });
      expect(mockTrackError).toHaveBeenCalledTimes(1);
      expect(mockTrackError).toHaveBeenCalledWith(
        'checkout_savings_goals_fetch',
        'Request timed out after 10000ms',
        expect.objectContaining({
          error_category: 'timeout',
          error_retryable: true,
          retry_count: 1,
        })
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not track fetch errors after unmount cancellation', async () => {
    let rejectGoals: (error: Error) => void = () => undefined;
    mockListSavingsGoals.mockReturnValue(
      new Promise((_, reject) => {
        rejectGoals = reject;
      })
    );
    const { unmount } = renderHook(() =>
      useCheckoutSavings({
        customerId: 'customer-1',
        isAuthenticated: true,
        items: [{ product_id: 'product-1', variant_id: null }],
        merchantId: 'merchant-1',
        merchantSlug: 'ogabassey',
      })
    );

    unmount();

    await act(async () => {
      rejectGoals(new Error('Cancelled request failed'));
      await Promise.resolve();
    });

    expect(mockTrackError).not.toHaveBeenCalled();
  });
});
