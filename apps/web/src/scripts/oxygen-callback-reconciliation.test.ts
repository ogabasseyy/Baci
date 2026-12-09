import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runOxygenBookingCancellationBackground } from '@/lib/payments/oxygen/background-booking-cancellation';
import { runOxygenEligibilityBackground } from '@/lib/payments/oxygen/background-eligibility';
import { OXYGEN_CALLBACK_MIN_REMAINING_MS } from '@/lib/payments/oxygen/reconciliation-budget';
import { readOxygenCallbackBacklog } from '@/lib/payments/oxygen/runtime-callback-backlog';
import { connectOxygenRuntime } from '@/lib/payments/oxygen/runtime-connection';
import { reconcileOxygenCallbacks } from '@/lib/payments/oxygen/runtime-reconciliation';

vi.mock('dotenv/config', () => ({}));
vi.mock('@/lib/payments/oxygen/background-booking-cancellation', () => ({
  runOxygenBookingCancellationBackground: vi.fn(),
}));
vi.mock('@/lib/payments/oxygen/background-eligibility', () => ({
  runOxygenEligibilityBackground: vi.fn(),
}));
vi.mock('@/lib/payments/oxygen/runtime-callback-backlog', () => ({
  readOxygenCallbackBacklog: vi.fn(),
}));
vi.mock('@/lib/payments/oxygen/runtime-connection', () => ({
  connectOxygenRuntime: vi.fn(),
}));
vi.mock('@/lib/payments/oxygen/runtime-reconciliation', () => ({
  reconcileOxygenCallbacks: vi.fn(),
}));

import { runOxygenCallbackReconciliationCli } from './oxygen-callback-reconciliation';

describe('oxygen-callback-reconciliation CLI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('exits 0 immediately when both workers are disabled', async () => {
    vi.stubEnv('OXYGEN_CALLBACK_DRAIN_ENABLED', 'false');
    vi.stubEnv('OXYGEN_ELIGIBILITY_BACKGROUND_ENABLED', 'false');
    vi.stubEnv('OXYGEN_BOOKING_CANCELLATION_DRAIN_ENABLED', 'false');
    await expect(runOxygenCallbackReconciliationCli()).resolves.toBe(0);
  });

  it('drains callbacks and booking cancellations even after an eligibility worker failure', async () => {
    vi.stubEnv('OXYGEN_CALLBACK_DRAIN_ENABLED', 'true');
    vi.stubEnv('OXYGEN_ELIGIBILITY_BACKGROUND_ENABLED', 'true');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(connectOxygenRuntime).mockReturnValue({
      worker: vi.fn().mockResolvedValue({ rpc: vi.fn() }),
      partnerReference: 'test-partner',
      environment: 'staging',
    } as NonNullable<ReturnType<typeof connectOxygenRuntime>>);
    vi.mocked(runOxygenBookingCancellationBackground).mockResolvedValueOnce({
      completed: 1,
      failed: 0,
    });
    vi.mocked(runOxygenEligibilityBackground).mockRejectedValueOnce(
      new Error('eligibility worker unavailable')
    );
    vi.mocked(readOxygenCallbackBacklog).mockResolvedValue({
      oldestAgeSeconds: null,
      pendingCount: 0,
      capped: false,
    });

    const exitCode = await runOxygenCallbackReconciliationCli();

    expect(runOxygenBookingCancellationBackground).toHaveBeenCalledOnce();
    expect(reconcileOxygenCallbacks).toHaveBeenCalledOnce();
    expect(exitCode).toBe(1);
  });

  it('drains pending booking cancellations when OXYGEN_ELIGIBILITY_BACKGROUND_ENABLED is true', async () => {
    vi.stubEnv('OXYGEN_CALLBACK_DRAIN_ENABLED', 'false');
    vi.stubEnv('OXYGEN_ELIGIBILITY_BACKGROUND_ENABLED', 'true');
    vi.mocked(connectOxygenRuntime).mockReturnValue({
      worker: vi.fn().mockResolvedValue({ rpc: vi.fn() }),
      provider: { call: vi.fn() },
      hosts: new Set(),
      partnerReference: 'test-partner',
      environment: 'production',
    } as NonNullable<ReturnType<typeof connectOxygenRuntime>>);
    vi.mocked(runOxygenEligibilityBackground).mockResolvedValueOnce(undefined);
    vi.mocked(runOxygenBookingCancellationBackground).mockResolvedValueOnce({
      completed: 1,
      failed: 0,
    });

    const exitCode = await runOxygenCallbackReconciliationCli();

    expect(runOxygenBookingCancellationBackground).toHaveBeenCalledOnce();
    expect(exitCode).toBe(0);
  });

  it('reserves OXYGEN_CALLBACK_MIN_REMAINING_MS + 10s for callbacks even after elapsed booking cancellation work', async () => {
    vi.useFakeTimers();
    try {
      const startTime = new Date('2026-12-08T12:00:00Z');
      vi.setSystemTime(startTime);
      vi.stubEnv('OXYGEN_CALLBACK_DRAIN_ENABLED', 'true');
      vi.stubEnv('OXYGEN_ELIGIBILITY_BACKGROUND_ENABLED', 'true');
      vi.spyOn(console, 'log').mockImplementation(() => {});
      vi.mocked(connectOxygenRuntime).mockReturnValue({
        worker: vi.fn().mockResolvedValue({ rpc: vi.fn() }),
        provider: { call: vi.fn() },
        hosts: new Set(),
        partnerReference: 'test-partner',
        environment: 'production',
      } as NonNullable<ReturnType<typeof connectOxygenRuntime>>);

      const events: string[] = [];
      let bookingDeadline: number | undefined;
      let remainingAtCallbackStart: number | undefined;
      vi.mocked(runOxygenBookingCancellationBackground).mockImplementationOnce(
        async (opts) => {
          events.push('booking_cancellation');
          bookingDeadline = opts.deadlineMs;
          // Booking cancellation consumes 40 seconds of elapsed runtime.
          vi.advanceTimersByTime(40_000);
          return { completed: 1, failed: 0 };
        }
      );
      vi.mocked(reconcileOxygenCallbacks).mockImplementationOnce(
        async (_worker, _provider, _partner, _hosts, _payment, _filter, opts) => {
          events.push('callbacks');
          remainingAtCallbackStart =
            (opts?.deadlineMs ?? 0) - Date.now();
          vi.advanceTimersByTime(5_000);
        }
      );
      vi.mocked(runOxygenEligibilityBackground).mockImplementationOnce(
        async () => {
          events.push('eligibility');
        }
      );
      vi.mocked(readOxygenCallbackBacklog).mockResolvedValueOnce({
        oldestAgeSeconds: null,
        pendingCount: 0,
        capped: false,
      });

      const exitCode = await runOxygenCallbackReconciliationCli();

      const expectedReserveMs = OXYGEN_CALLBACK_MIN_REMAINING_MS + 10_000;
      const elapsedBookingMs = 40_000;
      const workerBudgetMs = 300_000;

      expect(exitCode).toBe(0);
      expect(bookingDeadline).toBe(
        startTime.getTime() + workerBudgetMs - expectedReserveMs
      );
      expect(events).toEqual([
        'booking_cancellation',
        'callbacks',
        'eligibility',
      ]);
      expect(remainingAtCallbackStart).toBe(workerBudgetMs - elapsedBookingMs);
      expect(remainingAtCallbackStart).toBeGreaterThan(
        OXYGEN_CALLBACK_MIN_REMAINING_MS
      );
    } finally {
      vi.useRealTimers();
    }
  });
});
