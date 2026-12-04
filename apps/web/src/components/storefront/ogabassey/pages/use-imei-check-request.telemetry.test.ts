import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureClientEvent } from '@/lib/posthog/capture-client-event';
import { useImeiCheckRequest } from './use-imei-check-request';

vi.mock('@/lib/posthog/capture-client-event', () => ({
  captureClientEvent: vi.fn(),
}));

describe('IMEI attempt telemetry', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ success: false, error: 'Unauthorized' }),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    { tier: 'full', followUp: false, currency: 'NGN', source: 'checker' },
    {
      tier: 'blacklist',
      followUp: true,
      currency: 'USDT',
      source: 'blacklist_follow_up',
    },
  ] as const)('records only approved fields for $source', async ({
    tier,
    followUp,
    currency,
    source,
  }) => {
    const { result } = renderHook(() => useImeiCheckRequest('ogabassey'));

    await act(async () => {
      await result.current.runCheck(
        tier,
        '354442067957452',
        'smartphone',
        followUp,
        currency
      );
    });

    expect(result.current.needsSignIn).toBe(true);
    expect(vi.mocked(captureClientEvent).mock.calls).toEqual([
      [
        'imei_check_attempted',
        {
          merchant_slug: 'ogabassey',
          service_tier: tier,
          device_category: 'smartphone',
          payment_currency: currency,
          source,
        },
      ],
    ]);
  });

  it('records nothing when the device identifier is invalid', async () => {
    const { result } = renderHook(() => useImeiCheckRequest('ogabassey'));

    await act(async () => {
      await result.current.runCheck('full', '354442067957453', 'smartphone');
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(captureClientEvent).not.toHaveBeenCalled();
  });
});
