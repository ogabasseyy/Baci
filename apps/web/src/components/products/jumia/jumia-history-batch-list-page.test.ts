import { describe, expect, it } from 'vitest';
import { encodeJumiaProductExportBatchCursor } from '@/schemas/jumia/product-export-batch-control';
import { parseJumiaHistoryBatchListPage } from './jumia-history-batch-list-page';

const merchantId = '10000000-0000-4000-8000-000000000001';
const batch = {
  id: '30000000-0000-4000-8000-000000000003',
  status: 'cancelled',
  totalItems: 4,
  cancelledItems: 4,
  businessClientCode: 'client-ng',
  countryCode: 'NG',
  integrationId: '40000000-0000-4000-8000-000000000004',
  createdAt: '2026-12-02T21:00:00.123456+00:00',
  updatedAt: '2026-12-02T21:00:01.234567+00:00',
};
const newer = {
  ...batch,
  id: '30000000-0000-4000-8000-000000000002',
  createdAt: '2026-12-02T20:00:00.123457-01:00',
};
const older = {
  ...batch,
  id: '30000000-0000-4000-8000-000000000004',
  createdAt: '2026-12-02T22:00:00.123455+01:00',
};
const equalTimeLowerUuid = {
  ...batch,
  id: '30000000-0000-4000-8000-000000000001',
};
const ordered = [
  ...Array.from({ length: 24 }, (_, index) => ({
    ...batch,
    id: `30000000-0000-4000-8000-${String(27 - index).padStart(12, '0')}`,
  })),
  batch,
];
const token = (position: typeof batch, id = merchantId) =>
  encodeJumiaProductExportBatchCursor(
    { kind: 'list', merchantId: id },
    position
  );
const newest = { batches: ordered, nextCursor: token(batch) };

describe('parseJumiaHistoryBatchListPage', () => {
  it('accepts descending PostgreSQL microseconds across time-zone offsets', () => {
    const result = parseJumiaHistoryBatchListPage(
      { batches: [newer, batch, older], nextCursor: null },
      merchantId,
      null
    );
    expect(result?.batches).toEqual([newer, batch, older]);
    expect(
      parseJumiaHistoryBatchListPage(
        { batches: [batch, newer], nextCursor: null },
        merchantId,
        null
      )
    ).toBeNull();
  });

  it('advances to a lower UUID at the same timestamp and lets microseconds outrank UUID', () => {
    const first = parseJumiaHistoryBatchListPage(newest, merchantId, null);
    expect(first?.next?.cursor).toBe(newest.nextCursor);
    expect(
      parseJumiaHistoryBatchListPage(
        { batches: [equalTimeLowerUuid], nextCursor: null },
        merchantId,
        first?.next ?? null
      )?.batches
    ).toEqual([equalTimeLowerUuid]);
    const olderWithUnusedId = {
      ...older,
      id: '70000000-0000-4000-8000-000000000004',
    };
    expect(
      parseJumiaHistoryBatchListPage(
        { batches: [olderWithUnusedId], nextCursor: null },
        merchantId,
        first?.next ?? null
      )?.batches
    ).toEqual([olderWithUnusedId]);
  });

  it.each([
    ['the last batch again', batch],
    ['a newer microsecond even with a lower UUID', newer],
    [
      'a higher UUID at the same instant',
      { ...batch, id: '90000000-0000-4000-8000-000000000001' },
    ],
    ['a duplicate prior-row UUID with a changed timestamp', older],
  ])('rejects a continuation containing %s', (_, row) => {
    const first = parseJumiaHistoryBatchListPage(newest, merchantId, null);
    expect(first?.next).toBeDefined();
    expect(
      parseJumiaHistoryBatchListPage(
        { batches: [row], nextCursor: null },
        merchantId,
        first?.next ?? null
      )
    ).toBeNull();
  });

  it.each([
    [
      'a cursor in another merchant scope',
      token(batch, '90000000-0000-4000-8000-000000000001'),
    ],
    ['a cursor for the wrong row', token(ordered[0] ?? batch)],
    [
      'a detail cursor',
      encodeJumiaProductExportBatchCursor(
        { kind: 'item', merchantId, batchId: batch.id },
        batch
      ),
    ],
    ['a noncanonical cursor', `${token(batch)}=`],
    ['an oversized cursor', 'A'.repeat(257)],
  ])('rejects %s', (_, cursor) => {
    expect(
      parseJumiaHistoryBatchListPage(
        { ...newest, nextCursor: cursor },
        merchantId,
        null
      )
    ).toBeNull();
  });

  it('rejects an empty continuation carrying the same cursor', () => {
    const first = parseJumiaHistoryBatchListPage(newest, merchantId, null);
    expect(first?.next).toBeDefined();
    expect(
      parseJumiaHistoryBatchListPage(
        { batches: [], nextCursor: newest.nextCursor },
        merchantId,
        first?.next ?? null
      )
    ).toBeNull();
  });

  it.each([
    [
      'duplicate rows',
      {
        batches: [batch, { ...batch, createdAt: older.createdAt }],
        nextCursor: null,
      },
    ],
    [
      'an oversized page',
      { batches: [...ordered, equalTimeLowerUuid], nextCursor: null },
    ],
    [
      'a partial page advertising a next cursor',
      { batches: [batch], nextCursor: token(batch) },
    ],
    [
      'cancelled counts exceeding original counts',
      { batches: [{ ...batch, cancelledItems: 5 }], nextCursor: null },
    ],
    [
      'an exposure of undeclared row fields',
      { batches: [{ ...batch, providerPayload: 'private' }], nextCursor: null },
    ],
    [
      'an invalid timestamp for PostgreSQL',
      {
        batches: [{ ...batch, createdAt: '2026-12-02T21:00:00.123456+23:00' }],
        nextCursor: null,
      },
    ],
    ['a missing next cursor', { batches: [batch] }],
  ])('withholds a response with %s', (_, payload) => {
    expect(
      parseJumiaHistoryBatchListPage(payload, merchantId, null)
    ).toBeNull();
  });
});
