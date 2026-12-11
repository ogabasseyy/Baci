import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  bookingCancellationCompletionDeadlineMs,
  withBookingCancellationDeadlineProvider,
} from './background-booking-cancellation-deadline';
import { getOxygenCallBudget } from './call-budget';

describe('background-booking-cancellation deadline helpers', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('aborts the propagated budget signal when a provider call exceeds deadlineMs', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-08T12:00:00Z'));
    let capturedSignal: AbortSignal | undefined;
    const provider = withBookingCancellationDeadlineProvider(
      {
        call: () => {
          capturedSignal = getOxygenCallBudget()?.signal;
          return new Promise(() => {});
        },
      },
      Date.now() + 1_000
    );

    const pending = provider.call('cancel', { loan_reference: 'loan-1' });
    const assertion = expect(pending).rejects.toThrow(
      'Oxygen booking cancellation deadline exceeded'
    );
    await vi.advanceTimersByTimeAsync(1_000);
    await assertion;
    expect(capturedSignal?.aborted).toBe(true);
    expect(bookingCancellationCompletionDeadlineMs(Date.now())).toBe(
      Date.now() + 3_000
    );
  });
});
