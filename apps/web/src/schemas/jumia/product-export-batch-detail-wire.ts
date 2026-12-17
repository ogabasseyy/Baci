import { z } from 'zod';
import { jumiaSavedHistoryObservationSchema } from './history-refresh-action';
import {
  jumiaProductExportBatchFeedResponseSchema,
  jumiaProductExportBatchItemResponseSchema,
  jumiaProductExportBatchResponseSchema,
} from './product-export-batch-control-response';

// Reuse the actual R2 scalar validators while checking the transformed
// camelCase JSON, not the route's snake_case database projection.
const batch = jumiaProductExportBatchResponseSchema.in.shape;
const item = jumiaProductExportBatchItemResponseSchema.in.shape;
const feed = jumiaProductExportBatchFeedResponseSchema.in.shape;

export const jumiaProductExportBatchWireSchema = z
  .strictObject({
    id: batch.id,
    status: batch.status,
    totalItems: batch.total_items,
    cancelledItems: batch.cancelled_items,
    businessClientCode: batch.business_client_code,
    countryCode: batch.country_code,
    integrationId: batch.integration_id,
    createdAt: batch.created_at,
    updatedAt: batch.updated_at,
  })
  .refine((row) => row.cancelledItems <= row.totalItems, {
    path: ['cancelledItems'],
  });

const itemSchema = z.strictObject({
  id: item.id,
  sourceProductId: item.source_product_id,
  sourceVariantId: item.source_variant_id,
  batchFeedId: item.batch_feed_id,
  submissionStatus: item.submission_status,
  duplicateCheckStatus: item.duplicate_check_status,
  createdAt: item.created_at,
});

const feedSchema = z.strictObject({
  id: feed.id,
  feedId: feed.feed_id,
  status: feed.status,
  chunkIndex: feed.chunk_index,
  createdAt: feed.created_at,
});

// Match the R2 route cap and cursor syntax without bringing the server-only
// cursor decoder into this client-facing path.
const MAX_DETAIL_ROWS = 50;
const count = z.int().min(0).max(2000);
export const jumiaProtectedHistorySchema = z
  .strictObject({
    batchId: batch.id,
    observedAt: batch.updated_at,
    attempted: count,
    receipted: count,
    unresolved: count,
    disputed: count,
    disputes: z.array(feed.id).max(MAX_DETAIL_ROWS),
  })
  .refine(
    (row) =>
      row.receipted + row.disputed <= row.attempted &&
      row.disputed <= row.unresolved &&
      row.unresolved <= row.attempted &&
      new Set(row.disputes).size === row.disputes.length
  );

const page = {
  batch: jumiaProductExportBatchWireSchema,
  protectedHistory: jumiaProtectedHistorySchema.optional(),
  nextCursor: z
    .string()
    .min(1)
    .max(256)
    .regex(/^[A-Za-z0-9_-]+$/)
    .nullable(),
};

export const jumiaProductExportBatchDetailWireSchema = z.discriminatedUnion(
  'section',
  [
    z
      .strictObject({
        ...page,
        section: z.literal('items'),
        items: z.array(itemSchema).max(MAX_DETAIL_ROWS),
        feeds: z.tuple([]),
        savedObservations: z
          .array(jumiaSavedHistoryObservationSchema)
          .max(MAX_DETAIL_ROWS)
          .optional(),
      })
      .refine(({ items, savedObservations }) => {
        const pending = new Set(items.map(({ id }) => id));
        return (
          !savedObservations ||
          savedObservations.every(({ itemId }) => pending.delete(itemId))
        );
      }),
    z.strictObject({
      ...page,
      section: z.literal('feeds'),
      items: z.tuple([]),
      feeds: z.array(feedSchema).max(MAX_DETAIL_ROWS),
    }),
  ]
);

export const jumiaProductExportBatchDetailRequestScopeSchema = z.strictObject({
  batchId: batch.id.transform((id) => id.toLowerCase()),
  section: z.enum(['items', 'feeds']),
});
