import { expect, it, vi } from 'vitest';
import { type ArchiveRetry, continueArchiveSettlement } from './archive-alarm';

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
  expect(writeRetry).toHaveBeenCalledWith({ failures: 3, retryAtMs: 24_000 });
  expect(schedule).toHaveBeenCalledWith(24_000);
});
