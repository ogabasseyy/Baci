import { z } from 'zod';
import {
  hasCompleteJumiaBatchEvidence,
  jumiaBatchIntentRpcRowSchema,
  jumiaExactBatchEvidenceSchema,
} from './product-export-batch-intent';

const digest = z.string().regex(/^jumia-exact-batch-v1:[0-9a-f]{64}$/);
const jumiaCategoryCode = z.string().regex(/^[1-9][0-9]{0,14}$/);
const key = z
  .string()
  .min(8)
  .max(200)
  .refine((value) => value === value.trim() && !/[\p{Cc}]/u.test(value));

export const batchReviewRequestSchema = z.strictObject({
  merchantId: z.uuid(),
  integrationId: z.uuid(),
  selectionId: z.uuid(),
  sourceCategoryId: z.uuid(),
  jumiaCategoryCode,
});

export const batchHandoffRequestSchema = batchReviewRequestSchema.extend({
  digest,
  idempotencyKey: key,
});
export const batchEndpointRequestSchema = z.union([
  batchHandoffRequestSchema,
  batchReviewRequestSchema,
]);

export const batchReviewSchema = jumiaExactBatchEvidenceSchema
  .extend({ digest })
  .refine(hasCompleteJumiaBatchEvidence);

const shopId = jumiaExactBatchEvidenceSchema.shape.shopId;
const businessClient =
  jumiaExactBatchEvidenceSchema.shape.intent.shape.businessClientCode;

export const batchStagingDestinationSchema = z.object({
  id: z.uuid(),
  shop_id: shopId,
  marketplace_key: businessClient,
  country_code: z.literal('NG'),
  is_active: z.literal(true),
});

export const batchHandoffResponseSchema = z.strictObject({
  batchId: jumiaBatchIntentRpcRowSchema.shape.batch_id,
  totalItems: jumiaBatchIntentRpcRowSchema.shape.total_items,
  status: jumiaBatchIntentRpcRowSchema.shape.status,
  replayed: jumiaBatchIntentRpcRowSchema.shape.replayed,
});

export const pendingBatchConfirmationSchema = z.strictObject({
  request: batchHandoffRequestSchema,
  totalItems: batchHandoffResponseSchema.shape.totalItems,
  shopId,
  businessClientCode: businessClient,
});

export type BatchReviewRequest = z.infer<typeof batchReviewRequestSchema>;
export type BatchStagingDestination = z.infer<
  typeof batchStagingDestinationSchema
>;
export type BatchReview = z.infer<typeof batchReviewSchema>;
export type BatchHandoffReceipt = z.infer<typeof batchHandoffResponseSchema>;
export type PendingBatchConfirmation = z.infer<
  typeof pendingBatchConfirmationSchema
>;
