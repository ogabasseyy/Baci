import { expect, it } from 'vitest';
import { snapshotPublicationSchema } from './snapshot-publication';

it('preserves schedule fields and valid publication timestamps', () => {
  const value = { merchantId: 'm', events: [], updatedAtMs: 10 };
  expect(snapshotPublicationSchema.parse(value)).toEqual(value);
});

it('rejects non-objects and lets the writer default invalid timestamps', () => {
  expect(snapshotPublicationSchema.safeParse(null).success).toBe(false);
  for (const updatedAtMs of [
    undefined,
    '10',
    Number.NaN,
    Number.POSITIVE_INFINITY,
  ]) {
    expect(
      snapshotPublicationSchema.parse({ updatedAtMs }).updatedAtMs
    ).toBeUndefined();
  }
});
