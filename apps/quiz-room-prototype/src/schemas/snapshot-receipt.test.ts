import { describe, expect, it } from 'vitest';
import { snapshotReceiptSchema } from './snapshot-receipt';

describe('snapshotReceiptSchema', () => {
  it.each([
    { applied: false },
    { applied: true, mirrored: false, snapshot: { events: [] } },
  ])('accepts current and legacy receipts', (receipt) => {
    expect(snapshotReceiptSchema.parse(receipt)).toEqual(receipt);
  });
  it.each([
    null,
    {},
    { applied: 'true' },
    { applied: true, mirrored: 'false' },
  ])('rejects invalid receipts', (receipt) => {
    expect(snapshotReceiptSchema.safeParse(receipt).success).toBe(false);
  });
});
