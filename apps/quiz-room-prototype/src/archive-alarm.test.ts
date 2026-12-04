import { expect, it, vi } from 'vitest';
import {
  type ArchiveRetry,
  continueArchiveSettlement,
  resumeArchiveActivation,
} from './archive-alarm';
import { ArchiveWinnerIneligibleError } from './archive-winner-ineligible-error';

it('continues successful pages immediately and preserves the failed-page deadline across unrelated wakeups', async () => {
  let now = 10000;
  let remaining = 10;
  let fail = true;
  let retry: ArchiveRetry | undefined;
  const times: number[] = [];
  const step = vi.fn(async () => {
    if (fail) throw new Error('R2 unavailable');
    remaining--;
  });
  const deps = {
    clock: () => now,
    pending: () => remaining > 0,
    step,
    loadRetry: async () => retry,
    saveRetry: async (value: ArchiveRetry | undefined) => {
      retry = value;
    },
    schedule: async (at: number) => {
      times.push(at);
    },
  };
  await continueArchiveSettlement(deps);
  expect(times.at(-1)).toBe(11000);
  now = 10001;
  await continueArchiveSettlement(deps);
  expect(step).toHaveBeenCalledTimes(1);
  now = 11000;
  await continueArchiveSettlement(deps);
  expect(times.at(-1)).toBe(13000);
  now = 13000;
  fail = false;
  await continueArchiveSettlement(deps);
  expect(remaining).toBe(6);
  expect(times.at(-1)).toBe(now);
  expect(retry).toBeUndefined();
  fail = true;
  await continueArchiveSettlement(deps);
  expect(times.at(-1)).toBe(14000);
});

it('preserves increasing backoff when a partially successful batch still fails', async () => {
  const now = 20_000;
  const writeRetry = vi.fn();
  const schedule = vi.fn();
  const step = vi
    .fn<() => Promise<void>>()
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('Intermittent storage failure'));

  await continueArchiveSettlement({
    clock: () => now,
    pending: () => true,
    step,
    loadRetry: async () => ({ failures: 2, retryAtMs: now }),
    saveRetry: writeRetry,
    schedule,
  });

  expect(step).toHaveBeenCalledTimes(2);
  expect(writeRetry).toHaveBeenCalledWith({
    failures: 3,
    retryAtMs: 24_000,
    reason: 'Archive settlement step failed',
  });
  expect(schedule).toHaveBeenCalledWith(24_000);
});

it('keeps a safe retry reason without copying provider diagnostics', async () => {
  const saveRetry = vi.fn();
  const step = vi
    .fn<() => Promise<void>>()
    .mockRejectedValueOnce(new Error('Missing sealed archive'))
    .mockRejectedValueOnce(
      new Error('Provider diagnostic contains private data')
    );
  const deps = {
    clock: () => 5_000,
    pending: () => true,
    step,
    loadRetry: async () => undefined,
    saveRetry,
    schedule: vi.fn(),
  };
  await continueArchiveSettlement(deps);
  await continueArchiveSettlement(deps);
  expect(saveRetry).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({ reason: 'Missing sealed archive' })
  );
  expect(saveRetry).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({ reason: 'Archive settlement step failed' })
  );
});

it.each([
  'Archive chain mismatch',
  'Expected room archive missing',
  'Invalid candidate continuation',
  'Invalid settlement response',
  'Missing archived event identity',
  'Repeated exclusion cursor',
  'Room archive seal disagrees with the coordinator',
])('retains the Worker-owned retry reason %s', async (reason) => {
  const saveRetry = vi.fn();

  await continueArchiveSettlement({
    clock: () => 5_000,
    pending: () => true,
    step: vi.fn().mockRejectedValue(new Error(reason)),
    loadRetry: async () => undefined,
    saveRetry,
    schedule: vi.fn(),
  });

  expect(saveRetry).toHaveBeenCalledWith({
    failures: 1,
    retryAtMs: 6_000,
    reason,
  });
});

it('holds an ineligible winner without spending periodic retries', async () => {
  let retry: ArchiveRetry | undefined;
  const step = vi.fn().mockRejectedValue(new ArchiveWinnerIneligibleError());
  const schedule = vi.fn();
  const deps = {
    clock: () => 5_000,
    pending: () => true,
    step,
    loadRetry: async () => retry,
    saveRetry: async (value: ArchiveRetry | undefined) => {
      retry = value;
    },
    schedule,
  };

  await continueArchiveSettlement(deps);
  expect(retry).toMatchObject({
    retryAtMs: null,
    reason: 'Staged archive winner is no longer eligible',
  });
  await continueArchiveSettlement(deps);
  expect(step).toHaveBeenCalledTimes(1);
  expect(schedule).not.toHaveBeenCalled();

  await resumeArchiveActivation(deps);
  expect(retry).toBeUndefined();
  expect(schedule).toHaveBeenCalledOnce();
  expect(schedule).toHaveBeenCalledWith(5_000);
});

it('rechecks timed winner ineligibility at the origin deadline without an operator', async () => {
  let now = 5_000;
  let retry: ArchiveRetry | undefined;
  let pending = true;
  const step = vi
    .fn()
    .mockRejectedValueOnce(new ArchiveWinnerIneligibleError(30_000))
    .mockImplementationOnce(async () => {
      pending = false;
    });
  const schedule = vi.fn();
  const deps = {
    clock: () => now,
    pending: () => pending,
    step,
    loadRetry: async () => retry,
    saveRetry: async (value: ArchiveRetry | undefined) => {
      retry = value;
    },
    schedule,
  };

  await continueArchiveSettlement(deps);
  expect(schedule).toHaveBeenLastCalledWith(30_000);
  expect(retry).toMatchObject({ retryAtMs: 30_000 });
  now = 29_999;
  await continueArchiveSettlement(deps);
  expect(step).toHaveBeenCalledOnce();

  now = 30_000;
  await continueArchiveSettlement(deps);
  expect(step).toHaveBeenCalledTimes(2);
  expect(retry).toBeUndefined();
});

it('overrides ordinary backoff for cancellation but not an operator activation retry', async () => {
  let retry: ArchiveRetry | undefined = {
    failures: 8,
    retryAtMs: 125_000,
    reason: 'Missing sealed archive',
  };
  const schedule = vi.fn();
  const deps = {
    clock: () => 5_000,
    loadRetry: async () => retry,
    saveRetry: async (value: ArchiveRetry | undefined) => {
      retry = value;
    },
    schedule,
  };

  await resumeArchiveActivation(deps);
  expect(retry?.retryAtMs).toBe(125_000);
  expect(schedule).not.toHaveBeenCalled();

  await resumeArchiveActivation(deps, 'cancelled');
  expect(retry).toBeUndefined();
  expect(schedule).toHaveBeenCalledExactlyOnceWith(5_000);
});
