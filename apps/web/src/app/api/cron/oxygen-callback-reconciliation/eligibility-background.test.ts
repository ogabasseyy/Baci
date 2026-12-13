import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  bookingCancel: vi.fn(),
  eligibilityBackground: vi.fn(),
  connect: vi.fn(),
  reconcile: vi.fn(),
  configuration: vi.fn(),
  refreshBanks: vi.fn(),
  readBanks: vi.fn(),
  getRedis: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/payments/oxygen/background-booking-cancellation', () => ({
  runOxygenBookingCancellationBackground: mocks.bookingCancel,
}));
vi.mock('@/lib/payments/oxygen/background-eligibility', () => ({
  runOxygenEligibilityBackground: mocks.eligibilityBackground,
}));
vi.mock('@/lib/payments/oxygen/runtime-connection', () => ({
  connectOxygenRuntime: mocks.connect,
}));
vi.mock('@/lib/payments/oxygen/runtime-reconciliation', () => ({
  reconcileOxygenCallbacks: mocks.reconcile,
}));
vi.mock('@/lib/payments/oxygen/runtime-configuration', () => ({
  readOxygenRuntimeConfiguration: mocks.configuration,
}));
vi.mock('@/lib/payments/oxygen/supported-bank-cache', () => ({
  refreshSupportedBanks: mocks.refreshBanks,
  readSupportedBanks: mocks.readBanks,
}));
vi.mock('@/lib/redis', () => ({ getRedis: mocks.getRedis }));

import { GET } from './route';

const request = (authorization?: string) =>
  new Request('https://example.test/api/cron/oxygen-callback-reconciliation', {
    headers: authorization ? { authorization } : {},
  });

describe('Oxygen callback reconciliation cron eligibility pass', () => {
  beforeEach(() => {
    vi.stubEnv('CRON_SECRET', 'secret');
    vi.stubEnv('OXYGEN_CALLBACK_DRAIN_ENABLED', 'true');
    mocks.connect.mockReset();
    mocks.bookingCancel
      .mockReset()
      .mockResolvedValue({ completed: 0, failed: 0 });
    mocks.eligibilityBackground.mockReset().mockResolvedValue(undefined);
    mocks.reconcile.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => vi.unstubAllEnvs());

  it('runs background eligibility after callbacks when OXYGEN_ELIGIBILITY_BACKGROUND_ENABLED is true', async () => {
    vi.stubEnv('OXYGEN_ELIGIBILITY_BACKGROUND_ENABLED', 'true');
    const worker = {
      rpc: vi.fn().mockResolvedValue({
        error: null,
        data: { pendingCount: 0, capped: false, oldestAgeSeconds: null },
      }),
    };
    const provider = { environment: 'production' };
    const hosts = new Set(['example.test']);
    mocks.connect.mockReturnValue({
      worker: vi.fn().mockResolvedValue(worker),
      provider,
      environment: 'production',
      hosts,
      partnerReference: 'partner',
      reconcilePaymentCallback: vi.fn(),
    });

    const response = await GET(request('Bearer secret'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      enabled: true,
      backlog: { pendingCount: 0, capped: false, oldestAgeSeconds: null },
      eligibility: true,
    });
    expect(mocks.bookingCancel).toHaveBeenCalledTimes(1);
    expect(mocks.reconcile).toHaveBeenCalledTimes(1);
    expect(mocks.eligibilityBackground).toHaveBeenCalledTimes(1);
    expect(mocks.reconcile.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.eligibilityBackground.mock.invocationCallOrder[0]
    );
    expect(mocks.eligibilityBackground).toHaveBeenCalledWith(
      expect.objectContaining({
        worker,
        provider,
        partner: 'partner',
        environment: 'production',
        hosts,
        deadlineMs: expect.any(Number),
      })
    );
  });

  it('reads callback backlog after eligibility completes so callbacks aging across 900s alert', async () => {
    vi.useFakeTimers();
    try {
      const startMs = new Date('2026-12-08T12:00:00Z').getTime();
      const pendingCreatedAtMs = startMs - 870_000;
      vi.setSystemTime(startMs);
      vi.stubEnv('OXYGEN_ELIGIBILITY_BACKGROUND_ENABLED', 'true');
      const worker = {
        rpc: vi.fn().mockImplementation(async () => ({
          error: null,
          data: {
            pendingCount: 1,
            capped: false,
            oldestAgeSeconds: Math.floor(
              (Date.now() - pendingCreatedAtMs) / 1000
            ),
          },
        })),
      };
      mocks.connect.mockReturnValue({
        worker: vi.fn().mockResolvedValue(worker),
        provider: { environment: 'production' },
        environment: 'production',
        hosts: new Set(['example.test']),
        partnerReference: 'partner',
        reconcilePaymentCallback: vi.fn(),
      });
      mocks.eligibilityBackground.mockImplementationOnce(async () => {
        vi.advanceTimersByTime(60_000);
      });

      const response = await GET(request('Bearer secret'));
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({
        error: 'Callback backlog requires attention',
        code: 'oxygen_callback_backlog',
      });
      expect(
        mocks.eligibilityBackground.mock.invocationCallOrder[0]
      ).toBeLessThan(worker.rpc.mock.invocationCallOrder[0]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('continues eligibility after callback failure and masks eligibility errors', async () => {
    vi.stubEnv('OXYGEN_ELIGIBILITY_BACKGROUND_ENABLED', 'true');
    const worker = {
      rpc: vi.fn().mockResolvedValue({
        error: null,
        data: { pendingCount: 0, capped: false, oldestAgeSeconds: null },
      }),
    };
    mocks.connect.mockReturnValue({
      worker: vi.fn().mockResolvedValue(worker),
      provider: { environment: 'production' },
      environment: 'production',
      hosts: new Set(['example.test']),
      partnerReference: 'partner',
      reconcilePaymentCallback: vi.fn(),
    });
    mocks.reconcile.mockRejectedValueOnce(new Error('secret-callback-err'));

    const callbackFailRes = await GET(request('Bearer secret'));
    expect(callbackFailRes.status).toBe(503);
    expect(await callbackFailRes.text()).not.toContain('secret-callback-err');
    expect(mocks.eligibilityBackground).toHaveBeenCalledTimes(1);

    mocks.eligibilityBackground.mockRejectedValueOnce(
      new Error('secret-eligibility-err')
    );
    const eligFailRes = await GET(request('Bearer secret'));
    expect(eligFailRes.status).toBe(503);
    expect(await eligFailRes.text()).not.toContain('secret-eligibility-err');
  });

  it('still reports oxygen_callback_backlog when backlog >= 900s and eligibility throws', async () => {
    vi.stubEnv('OXYGEN_ELIGIBILITY_BACKGROUND_ENABLED', 'true');
    const worker = {
      rpc: vi.fn().mockResolvedValue({
        error: null,
        data: { pendingCount: 2, capped: false, oldestAgeSeconds: 950 },
      }),
    };
    mocks.connect.mockReturnValue({
      worker: vi.fn().mockResolvedValue(worker),
      provider: { environment: 'production' },
      environment: 'production',
      hosts: new Set(['example.test']),
      partnerReference: 'partner',
      reconcilePaymentCallback: vi.fn(),
    });
    mocks.eligibilityBackground.mockRejectedValueOnce(
      new Error('secret-eligibility-err')
    );

    const response = await GET(request('Bearer secret'));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: 'Callback backlog requires attention',
      code: 'oxygen_callback_backlog',
    });
  });

  it('runs booking cancellation with reserved eligibility headroom and background eligibility when only OXYGEN_ELIGIBILITY_BACKGROUND_ENABLED is true', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-08T12:00:00Z'));
      vi.stubEnv('OXYGEN_CALLBACK_DRAIN_ENABLED', 'false');
      vi.stubEnv('OXYGEN_ELIGIBILITY_BACKGROUND_ENABLED', 'true');
      const worker = { rpc: vi.fn() };
      const provider = { environment: 'production' };
      const hosts = new Set(['example.test']);
      mocks.connect.mockReturnValue({
        worker: vi.fn().mockResolvedValue(worker),
        provider,
        environment: 'production',
        hosts,
        partnerReference: 'partner',
        reconcilePaymentCallback: vi.fn(),
      });
      mocks.bookingCancel.mockResolvedValueOnce({ completed: 1, failed: 0 });

      const response = await GET(request('Bearer secret'));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        enabled: true,
        bookingCancellation: { completed: 1, failed: 0 },
        eligibility: true,
      });
      expect(mocks.reconcile).not.toHaveBeenCalled();
      expect(mocks.bookingCancel).toHaveBeenCalledTimes(1);
      expect(mocks.eligibilityBackground).toHaveBeenCalledTimes(1);
      const [bookingCancelOptions] = mocks.bookingCancel.mock.calls[0];
      const [eligibilityOptions] = mocks.eligibilityBackground.mock.calls[0];
      expect(
        eligibilityOptions.deadlineMs - bookingCancelOptions.deadlineMs
      ).toBe(120_000);
    } finally {
      vi.useRealTimers();
    }
  });
});
