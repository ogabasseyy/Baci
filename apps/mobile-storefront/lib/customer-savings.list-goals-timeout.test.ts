import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { TimeoutError } from '@/lib/fetch-with-timeout';
import { mockFetchWithTimeout } from '@/lib/wallet-top-up.test-utils';

const { listSavingsGoals } =
  require('@/lib/customer-savings') as typeof import('@/lib/customer-savings');

describe('listSavingsGoals timeout forwarding', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('forwards timeoutMs to fetchWithTimeout and rejects stalled sockets at the deadline', async () => {
    jest.useFakeTimers();
    let capturedSignal: AbortSignal | undefined;
    mockFetchWithTimeout.mockImplementation(
      (_url: unknown, options: unknown) => {
        capturedSignal = (options as { signal?: AbortSignal }).signal;
        return new Promise(() => undefined);
      }
    );

    const pending = listSavingsGoals({
      merchantSlug: 'ogabassey',
      timeoutMs: 10_000,
    });
    const assertion = expect(pending).rejects.toThrow(new TimeoutError(10_000));

    await jest.advanceTimersByTimeAsync(10_000);
    await assertion;

    expect(mockFetchWithTimeout).toHaveBeenCalledWith(
      'https://usebaci.com/api/storefront/customer/savings/goals?merchantSlug=ogabassey',
      expect.objectContaining({
        method: 'GET',
        timeout: 10_000,
      })
    );
    expect(capturedSignal?.aborted).toBe(true);
  });
});
