import { z } from 'zod';
import { JumiaHistoryQcSchema } from './history-lifecycle';

const uuid = z.uuid().transform((value) => value.toLowerCase());
const count = z.int().min(0).max(2_000);
const scope = { merchantId: uuid, refreshId: uuid };

export const jumiaHistoryActionInputSchema = z.discriminatedUnion('mode', [
  z.strictObject({
    ...scope,
    mode: z.literal('observe'),
    cursor: uuid.nullable(),
  }),
  z.strictObject({ ...scope, mode: z.literal('reconcile'), cursor: z.null() }),
  z.strictObject({
    ...scope,
    mode: z.literal('retry-preflight'),
    cursor: z.null(),
  }),
]);

export const jumiaHistoryRetryReceiptSchema = z.strictObject({
  batchId: uuid,
  requeued: count.min(1),
});
export const jumiaHistoryRefreshResultSchema = z
  .strictObject({
    batchId: uuid,
    refreshId: uuid,
    checked: count,
    failed: count,
    total: count.min(1),
    complete: z.boolean(),
    nextCursor: uuid.nullable(),
    fresh: z
      .strictObject({
        itemId: uuid,
        live: z.boolean(),
        listing: z.strictObject({
          product: z.literal('found'),
          clientListing: z.enum(['active', 'inactive', 'deleted']),
          visibility: z.enum(['visible', 'not-visible']),
          qc: JumiaHistoryQcSchema,
        }),
      })
      .optional(),
  })
  .refine(
    (result) =>
      result.checked + result.failed <= result.total &&
      result.complete === (result.checked + result.failed === result.total) &&
      result.complete === (result.nextCursor === null) &&
      (!result.fresh ||
        (result.checked > 0 &&
          (!result.fresh.live ||
            (result.fresh.listing.qc === 'approved' &&
              result.fresh.listing.clientListing === 'active' &&
              result.fresh.listing.visibility === 'visible'))))
  );

export const jumiaHistoryReconciliationReceiptSchema = z.strictObject({
  batchId: uuid,
  refreshId: uuid,
  status: z.literal('requested'),
});
