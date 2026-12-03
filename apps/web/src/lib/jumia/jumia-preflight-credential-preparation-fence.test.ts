import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createJumiaPreflightCredentialFence } from './jumia-preflight-credential-preparation-fence';

const wall = Date.UTC(2030, 0, 1);

function start(canContinue?: () => boolean) {
  const controller = new AbortController();
  const budget = { deadline: 50_000, signal: controller.signal };
  return {
    fence: createJumiaPreflightCredentialFence(
      budget,
      wall + 30_000,
      wall,
      canContinue
    ),
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'performance'] });
  vi.setSystemTime(wall);
});
afterEach(() => void vi.useRealTimers());

it('does not add monotonic time after learning a shorter expiry on a stalled wall clock', () => {
  const { fence } = start();
  vi.spyOn(performance, 'now').mockReturnValue(9_000);

  expect(fence.cap(wall + 10_000)).toBe(true);
  expect(fence.reader().deadline).toBe(10_000);
  expect(fence.remaining()).toBe(1_000);
});

it('does not widen the original ticket window after learning a later token expiry', () => {
  const { fence } = start();

  expect(fence.cap(wall + 60_000)).toBe(true);
  expect(fence.reader().deadline).toBe(30_000);
});

it('permanently retires old reader handles when its monotonic clock rolls back', () => {
  const { fence } = start();
  const reader = fence.reader();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
  expect(reader.isCurrent()).toBe(true);

  clock.mockReturnValue(999);
  expect(reader.isCurrent()).toBe(false);
  clock.mockReturnValue(2000);
  expect(reader.isCurrent()).toBe(false);
});

it('does not reopen a reader after the caller withdrew authority', () => {
  const canContinue = vi.fn(() => true);
  const { fence } = start(canContinue);
  const reader = fence.reader();
  expect(reader.isCurrent()).toBe(true);

  canContinue.mockReturnValue(false);
  expect(reader.isCurrent()).toBe(false);
  canContinue.mockReturnValue(true);
  expect(reader.isCurrent()).toBe(false);
});
