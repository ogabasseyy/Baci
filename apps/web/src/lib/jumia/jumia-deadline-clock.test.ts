import { afterEach, expect, it, vi } from 'vitest';
import { createJumiaDeadlineClock } from './jumia-deadline-clock';

afterEach(() => vi.restoreAllMocks());

it('honors a tighter wall sample and keeps spending its budget after wall rewind', () => {
  const wall = vi.spyOn(Date, 'now').mockReturnValue(10_000);
  const mono = vi.spyOn(performance, 'now').mockReturnValue(20);
  const now = createJumiaDeadlineClock();
  mono.mockReturnValue(30);
  wall.mockReturnValue(10_200);
  expect(now()).toBe(10_200);
  mono.mockReturnValue(40);
  wall.mockReturnValue(9_000);
  expect(now()).toBe(10_210);
});

it('permanently closes if the monotonic timeline is malformed or regresses', () => {
  const mono = vi.spyOn(performance, 'now').mockReturnValue(20);
  const now = createJumiaDeadlineClock();
  mono.mockReturnValue(19);
  expect(now()).toBe(Number.POSITIVE_INFINITY);
  mono.mockReturnValue(30);
  expect(now()).toBe(Number.POSITIVE_INFINITY);
});
