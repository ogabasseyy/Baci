import { z } from 'zod';

// Validate the frozen R2 row projections without converting PostgreSQL's
// microsecond timestamps to JavaScript Date or exposing undeclared DB fields.
const timestampSchema = z.iso
  .datetime({ offset: true })
  .refine((timestamp) => !/\.\d{7}/.test(timestamp));
const nonBlankTextSchema = z
  .string()
  .refine((value) => value.trim().length > 0);
const countSchema = z.int32().nonnegative();

const batchStatusSchema = z.enum([
  'preflight',
  'preflight_blocked',
  'queued',
  'submitting',
  'in_progress',
  'completed',
  'partial',
  'failed',
  'submission_unknown',
  'cancelled',
]);

export const jumiaProductExportBatchResponseSchema = z
  .object({
    id: z.uuid(),
    status: batchStatusSchema,
    total_items: countSchema.positive(),
    cancelled_items: countSchema,
    business_client_code: nonBlankTextSchema,
    country_code: z.literal('NG'),
    integration_id: z.uuid(),
    created_at: timestampSchema,
    updated_at: timestampSchema,
  })
  .refine((row) => row.cancelled_items <= row.total_items, {
    path: ['cancelled_items'],
  })
  .transform((row) => ({
    id: row.id,
    status: row.status,
    totalItems: row.total_items,
    cancelledItems: row.cancelled_items,
    businessClientCode: row.business_client_code,
    countryCode: row.country_code,
    integrationId: row.integration_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));

export const jumiaProductExportBatchItemResponseSchema = z
  .object({
    id: z.uuid(),
    source_product_id: z.uuid(),
    source_variant_id: z.uuid().nullable(),
    batch_feed_id: z.uuid().nullable(),
    submission_status: z.enum([
      'queued',
      'processing',
      'completed',
      'failed',
      'submission_unknown',
      'cancelled',
    ]),
    duplicate_check_status: z.enum([
      'queued',
      'checking',
      'not_found',
      'found',
      'ambiguous',
      'failed',
    ]),
    created_at: timestampSchema,
  })
  .transform((row) => ({
    id: row.id,
    sourceProductId: row.source_product_id,
    sourceVariantId: row.source_variant_id,
    batchFeedId: row.batch_feed_id,
    submissionStatus: row.submission_status,
    duplicateCheckStatus: row.duplicate_check_status,
    createdAt: row.created_at,
  }));

export const jumiaProductExportBatchFeedResponseSchema = z
  .object({
    id: z.uuid(),
    feed_id: nonBlankTextSchema.nullable(),
    status: z.enum([
      'queued',
      'submitting',
      'processing',
      'completed',
      'failed',
      'submission_unknown',
      'cancelled',
    ]),
    chunk_index: countSchema,
    created_at: timestampSchema,
  })
  .transform((row) => ({
    id: row.id,
    feedId: row.feed_id,
    status: row.status,
    chunkIndex: row.chunk_index,
    createdAt: row.created_at,
  }));

export const jumiaProductExportBatchCancellationResponseSchema = z
  .object({
    batch_id: z.uuid(),
    status: batchStatusSchema,
    cancelled_items: countSchema,
  })
  .transform((row) => ({
    batchId: row.batch_id,
    status: row.status,
    cancelledItems: row.cancelled_items,
  }));
