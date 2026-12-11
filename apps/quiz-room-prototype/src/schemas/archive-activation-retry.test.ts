import { expect, it } from 'vitest';
import { archiveActivationRetryMsSchema } from './archive-activation-retry';

it('accepts only finite positive integer epoch milliseconds', () => {
  expect(
    archiveActivationRetryMsSchema.safeParse(1_800_000_000_000).success
  ).toBe(true);
  for (const value of [
    null,
    '1800000000000',
    -1,
    1.5,
    Number.POSITIVE_INFINITY,
    Number.MAX_SAFE_INTEGER,
  ]) {
    expect(archiveActivationRetryMsSchema.safeParse(value).success).toBe(false);
  }
});
