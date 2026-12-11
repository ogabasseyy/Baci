import { expect, it } from 'vitest';
import {
  rankProjectionStartSchema,
  rankProjectionTimingSchema,
} from './rank-projection-start';

it('accepts finite ordered timing and requires event and merchant for initialization', () => {
  const timing = { startsAtMs: 1, endsAtMs: 2 };
  expect(rankProjectionTimingSchema.safeParse(timing).success).toBe(true);
  expect(rankProjectionStartSchema.safeParse(timing).success).toBe(false);
  expect(
    rankProjectionStartSchema.safeParse({
      ...timing,
      eventId: 'event',
      merchantId: 'merchant',
    }).success
  ).toBe(true);
});

it.each([
  Number.NaN,
  Number.POSITIVE_INFINITY,
  1,
  0,
])('rejects invalid projection end %s', (endsAtMs) => {
  expect(
    rankProjectionTimingSchema.safeParse({ startsAtMs: 1, endsAtMs }).success
  ).toBe(false);
});
