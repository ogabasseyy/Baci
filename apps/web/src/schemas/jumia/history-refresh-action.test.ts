import { expect, it } from 'vitest';
import {
  jumiaHistoryReconciliationReceiptSchema,
  jumiaHistoryRefreshResultSchema,
} from './history-refresh-action';

const id = '10000000-0000-4000-8000-000000000001';
const result = {
  batchId: id,
  refreshId: id,
  checked: 1,
  failed: 0,
  total: 2,
  complete: false,
  nextCursor: id,
};

it('accepts a bounded partial response with a server continuation', () => {
  expect(jumiaHistoryRefreshResultSchema.safeParse(result).success).toBe(true);
});

it.each([
  { complete: true },
  { nextCursor: null },
  { checked: 3 },
  { providerCursor: 'opaque' },
])('rejects inconsistent or internal response data %j', (patch) => {
  expect(
    jumiaHistoryRefreshResultSchema.safeParse({ ...result, ...patch }).success
  ).toBe(false);
});

it('never treats a requested protected pass as completed settlement', () => {
  expect(
    jumiaHistoryReconciliationReceiptSchema.safeParse({
      batchId: id,
      refreshId: id,
      status: 'requested',
    }).success
  ).toBe(true);
  expect(
    jumiaHistoryReconciliationReceiptSchema.safeParse({
      batchId: id,
      refreshId: id,
      status: 'settled',
    }).success
  ).toBe(false);
});
