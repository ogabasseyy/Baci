import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  awaitOxygenTokenWithinBudget,
  createOxygenBudgetFetchSignal,
  getOxygenCallBudget,
  isOxygenCallBudgetExhausted,
  OxygenBudgetTimeoutError,
  remainingOxygenCallBudgetMs,
  runWithOxygenCallBudget,
} from './call-budget';

describe('Oxygen call budget', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('propagates deadline and signal only within the active async scope', async () => {
    const controller = new AbortController();
    expect(getOxygenCallBudget()).toBeUndefined();

    await runWithOxygenCallBudget(
      { deadlineMs: 2_000, signal: controller.signal },
      async () => {
        expect(getOxygenCallBudget()).toEqual({
          deadlineMs: 2_000,
          signal: controller.signal,
        });
        expect(isOxygenCallBudgetExhausted(getOxygenCallBudget(), 1_500)).toBe(
          false
        );
        expect(remainingOxygenCallBudgetMs(getOxygenCallBudget(), 1_500)).toBe(
          500
        );
        expect(isOxygenCallBudgetExhausted(getOxygenCallBudget(), 2_000)).toBe(
          true
        );
        controller.abort();
        expect(isOxygenCallBudgetExhausted(getOxygenCallBudget(), 1_500)).toBe(
          true
        );
      }
    );

    expect(getOxygenCallBudget()).toBeUndefined();
  });

  it('aborts waiting token acquisition on deadline expiry and builds fetch signals when valid', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-08T12:00:00Z'));

    const lateReject = Promise.reject(new Error('late provider failure'));
    await expect(
      awaitOxygenTokenWithinBudget(lateReject, {
        deadlineMs: Date.now(),
      })
    ).rejects.toBeInstanceOf(OxygenBudgetTimeoutError);
    await Promise.resolve();

    expect(
      createOxygenBudgetFetchSignal({ deadlineMs: Date.now() })
    ).toBeNull();
    const signal = createOxygenBudgetFetchSignal({
      deadlineMs: Date.now() + 5_000,
    });
    expect(signal).not.toBeNull();
    expect(signal?.aborted).toBe(false);
  });
});
it('allows 40 seconds only for eligibility within the caller deadline', () => {
  const spy = vi.spyOn(AbortSignal, 'timeout');
  try {
    createOxygenBudgetFetchSignal(undefined, 0, 'eligibility');
    expect(spy).toHaveBeenLastCalledWith(40000);
    createOxygenBudgetFetchSignal({ deadlineMs: 2000 }, 0, 'eligibility');
    expect(spy).toHaveBeenLastCalledWith(2000);
    createOxygenBudgetFetchSignal(undefined, 0);
    expect(spy).toHaveBeenLastCalledWith(30000);
  } finally {
    spy.mockRestore();
  }
});
