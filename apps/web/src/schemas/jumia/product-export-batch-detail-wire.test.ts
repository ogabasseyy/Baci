import { describe, expect, it } from 'vitest';
import {
  jumiaProductExportBatchDetailWireSchema,
  jumiaProtectedHistorySchema,
} from './product-export-batch-detail-wire';

const id = '10000000-0000-4000-8000-000000000001';
const instant = '2026-12-17T01:00:00Z';
const snapshot = {
  batchId: id,
  observedAt: instant,
  attempted: 3,
  receipted: 1,
  unresolved: 2,
  disputed: 2,
  disputes: [id],
};
const response = {
  batch: {
    id,
    status: 'submission_unknown',
    totalItems: 4,
    cancelledItems: 1,
    businessClientCode: 'TEST-NG',
    countryCode: 'NG',
    integrationId: id,
    createdAt: instant,
    updatedAt: instant,
  },
  section: 'items',
  items: [],
  feeds: [],
  nextCursor: null,
  protectedHistory: snapshot,
};

describe('saved Jumia detail wire', () => {
  it('accepts a protected item page with batch-wide counts', () => {
    expect(
      jumiaProductExportBatchDetailWireSchema.safeParse(response).success
    ).toBe(true);
  });

  it.each([
    { feeds: [{}] },
    { nextCursor: 'https://example.invalid' },
    { batch: { ...response.batch, cancelledItems: 5 } },
    { extra: true },
  ])('rejects inappropriate page data %j', (patch) => {
    expect(
      jumiaProductExportBatchDetailWireSchema.safeParse({
        ...response,
        ...patch,
      }).success
    ).toBe(false);
  });

  it.each([
    { attempted: 2_001 },
    { receipted: 2 },
    { unresolved: 1 },
    { disputes: [id, id] },
    { payload: {} },
  ])('rejects contradictory or extraneous protected data %j', (patch) => {
    expect(
      jumiaProtectedHistorySchema.safeParse({ ...snapshot, ...patch }).success
    ).toBe(false);
  });
});
