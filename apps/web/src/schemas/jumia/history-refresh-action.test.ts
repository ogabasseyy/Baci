import { expect, it } from 'vitest';
import {
  jumiaHistoryActionInputSchema,
  jumiaHistoryReconciliationReceiptSchema,
  jumiaHistoryRefreshResultSchema,
  jumiaHistoryRetryReceiptSchema,
} from './history-refresh-action';

const id = '10000000-0000-4000-8000-000000000001';
const action = { merchantId: id, refreshId: id, mode: 'observe', cursor: id };

it('only accepts opaque continuation handles for display observation', () => {
  expect(jumiaHistoryActionInputSchema.safeParse(action).success).toBe(true);
  expect(
    jumiaHistoryActionInputSchema.safeParse({ ...action, mode: 'reconcile' })
      .success
  ).toBe(false);
  expect(
    jumiaHistoryActionInputSchema.safeParse({ ...action, accessToken: 'test' })
      .success
  ).toBe(false);
  expect(
    jumiaHistoryActionInputSchema.safeParse({
      ...action,
      cursor: 'raw provider cursor',
    }).success
  ).toBe(false);
});

it('requires a positive bounded duplicate-read receipt', () => {
  expect(
    jumiaHistoryRetryReceiptSchema.safeParse({ batchId: id, requeued: 1 })
      .success
  ).toBe(true);
  for (const requeued of [0, 2001, 1.5])
    expect(
      jumiaHistoryRetryReceiptSchema.safeParse({ batchId: id, requeued })
        .success
    ).toBe(false);
});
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
