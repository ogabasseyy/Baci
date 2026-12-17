import { z } from 'zod';
import {
  jumiaBatchIntentProofSchema,
  jumiaBatchIntentRpcRowSchema,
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

export const batchReviewSchema = z.strictObject({
  scope: z.literal('exact-selection'),
  shopId: z.string().min(1).max(256),
  countryCode: z.literal('NG'),
  digest,
  expiresAt: z.iso.datetime({ offset: true }),
  selectionProductCount: z.number().int().min(1).max(500),
  selectionItemCount: z.number().int().min(1).max(2000),
  intent: jumiaBatchIntentProofSchema.shape.intent,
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
});

export type BatchReviewRequest = z.infer<typeof batchReviewRequestSchema>;
export type BatchReview = z.infer<typeof batchReviewSchema>;
export type BatchHandoffReceipt = z.infer<typeof batchHandoffResponseSchema>;
export type PendingBatchConfirmation = z.infer<
  typeof pendingBatchConfirmationSchema
>;
