import { expect, it } from 'vitest';
import { snapshotPublicationSchema } from './snapshot-publication';

const snapshot = {
  merchantId: 'm',
  events: [{ id: 'event', status: 'active', title: 'Quiz' }],
};

it('preserves public event data and accepts a legacy publication without timestamps', () => {
  expect(snapshotPublicationSchema.parse(snapshot)).toEqual(snapshot);
  expect(
    snapshotPublicationSchema.parse({
      ...snapshot,
      updatedAtMs: 10,
      sourceUpdatedAtMs: 9,
    })
  ).toMatchObject({ updatedAtMs: 10, sourceUpdatedAtMs: 9 });
});

it.each([
  null,
  {},
  { ...snapshot, merchantId: ' ' },
  { ...snapshot, events: [{ id: 'event' }] },
  {
    ...snapshot,
    events: Array.from({ length: 201 }, () => ({
      id: 'event',
      status: 'active',
    })),
  },
  { ...snapshot, updatedAtMs: '10' },
  { ...snapshot, updatedAtMs: Number.NaN },
  { ...snapshot, sourceUpdatedAtMs: Number.POSITIVE_INFINITY },
])('rejects malformed publication data', (body) => {
  expect(snapshotPublicationSchema.safeParse(body).success).toBe(false);
});
