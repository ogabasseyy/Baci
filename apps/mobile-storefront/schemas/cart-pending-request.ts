import { z } from 'zod';

const item = z.object({
  productId: z.uuid(),
  variantId: z.uuid().optional(),
  condition: z.enum(['new', 'used', 'open_box', 'refurbished']).optional(),
  options: z.record(z.string(), z.string()).optional(),
});
const attachments = {
  voucherToken: z.string().optional(),
  voucherAwardId: z.string().optional(),
  negotiatedUnitPriceMinor: z.number().int().nonnegative().optional(),
  negotiationStatus: z.enum(['pending', 'accepted', 'rejected']).optional(),
  isSantaOffer: z.boolean().optional(),
  santaOfferId: z.uuid().optional(),
};
const line = z.object({
  item,
  quantity: z.number().int().min(1).max(10),
  // Coverage choices ride on create/replace/merge lines: without this
  // the parse strips paid assurance the snapshot explicitly carries.
  hasAssurance: z.boolean().optional(),
  ...attachments,
});
const operationId = z.string().min(1).max(128);
const command = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('add'),
    item,
    quantity: z.number().int().min(1).max(10),
    ...attachments,
  }),
  z.object({
    type: z.literal('set_quantity'),
    lineId: z.string().min(1),
    quantity: z.number().int().min(1).max(10),
  }),
  z.object({ type: z.literal('remove'), lineId: z.string().min(1) }),
  z.object({
    type: z.literal('set_assurance'),
    lineId: z.string().min(1),
    hasAssurance: z.boolean(),
  }),
  z.object({
    type: z.literal('set_negotiated_price'),
    lineId: z.string().min(1),
    negotiatedUnitPriceMinor: z.number().int().nonnegative().nullable(),
  }),
  z.object({ type: z.literal('clear') }),
  z.object({ type: z.literal('replace'), lines: z.array(line).max(20) }),
]);
// References are valid only during a locked, version-checked handoff merge.
// Keep normal command/account line parsing independent of this transport.
const handoffLine = z.union([
  z.object({
    sourceLineId: z.uuid(),
    item,
    quantity: z.number().int().min(1).max(10),
    hasAssurance: z.boolean().optional(),
  }),
  line.extend({ hasAssurance: z.boolean().optional() }).strict(),
]);
export const nativeHandoffRedeemSchema = z
  .object({
    token: z.string().regex(/^ch1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/),
    handoffId: z.uuid(),
    attemptId: operationId,
    choice: z.enum(['connect', 'merge', 'keep_existing']),
    destCartId: z.uuid().optional(),
    expectedIncomingVersion: z.number().int().min(1).optional(),
    expectedDestVersion: z.number().int().min(1).optional(),
    lines: z.array(handoffLine).max(40).optional(),
    resolutions: z
      .array(z.object({ item, keep: z.enum(['incoming', 'existing']) }))
      .max(20)
      .optional(),
  })
  .superRefine((value, context) => {
    if (value.choice !== 'merge') return;
    for (const key of [
      'lines',
      'destCartId',
      'expectedIncomingVersion',
      'expectedDestVersion',
    ] as const)
      if (value[key] === undefined)
        context.addIssue({
          code: 'custom',
          path: [key],
          message: 'A complete reviewed merge is required',
        });
  });
const accountLink = z.object({
  operationId,
  choice: z.enum(['keep_current', 'use_saved', 'merge']),
  expectedSavedCartId: z.uuid().nullable().optional(),
  expectedSavedVersion: z.number().int().min(1).optional(),
  expectedCurrentVersion: z.number().int().min(1).optional(),
  lines: z.array(line).max(20).optional(),
  resolutions: z
    .array(z.object({ item, keep: z.enum(['incoming', 'existing']) }))
    .max(20)
    .optional(),
});
export const exclusiveOfferRecoverySchema = z.object({
  productId: z.uuid(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  catalogUnitPriceMinor: z.number().int().nonnegative(),
  offeredUnitPriceMinor: z.number().int().nonnegative(),
  discounted: z.boolean(),
  beforeLineIds: z.array(z.string().min(1)).max(40),
  expiresAt: z
    .string()
    .min(1)
    .refine((value) => Number.isFinite(Date.parse(value))),
});
export type ExclusiveOfferRecoveryMeta = z.infer<
  typeof exclusiveOfferRecoverySchema
>;
const santaCleanupLineSchema = z.object({
  id: z.string().min(1),
  item,
  quantity: z.number().int().min(1).max(10),
  unitPriceMinor: z.number().int().nonnegative(),
  catalogUnitPriceMinor: z.number().int().nonnegative().optional(),
  lineTotalMinor: z.number().int().nonnegative(),
  negotiatedUnitPriceMinor: z.number().int().nonnegative().optional(),
  negotiationStatus: z.enum(['pending', 'accepted', 'rejected']).optional(),
  voucherToken: z.string().optional(),
  voucherAwardId: z.string().optional(),
  isSantaOffer: z.boolean().optional(),
  santaOperationId: operationId.optional(),
  hasAssurance: z.boolean().optional(),
  assuranceRate: z.number().optional(),
});
export const santaCleanupRecoverySchema = z.object({
  merchantId: z.uuid(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  checkoutSessionId: z.string().optional(),
  line: santaCleanupLineSchema,
});
export type SantaCleanupRecoveryMeta = z.infer<
  typeof santaCleanupRecoverySchema
>;
export const pendingCartBodySchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('account'),
    ownerSubject: z.uuid(),
    input: accountLink,
  }),
  z.object({ kind: z.literal('handoff'), input: nativeHandoffRedeemSchema }),
  z.object({
    kind: z.literal('create'),
    input: z.object({
      operationId,
      lines: z.array(line).max(20).optional(),
      currency: z
        .string()
        .regex(/^[A-Z]{3}$/)
        .optional(),
    }),
  }),
  z.object({
    kind: z.literal('command'),
    cartId: z.uuid(),
    input: z.object({
      operationId,
      expectedVersion: z.number().int().min(1),
      command,
    }),
    exclusiveOffer: exclusiveOfferRecoverySchema.optional(),
    santaCleanup: santaCleanupRecoverySchema.optional(),
  }),
]);
export type PendingCartBody = z.infer<typeof pendingCartBodySchema>;
