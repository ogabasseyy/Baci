import { z } from 'zod';

const references = z.strictObject({
  merchantId: z.uuid(),
  selectionId: z.uuid(),
  integrationId: z.uuid(),
  sourceCategoryId: z.uuid(),
});
// This is a comparison token for exact-selection evidence, not the R1
// page fingerprint or a bearer credential.
const digest = z.string().regex(/^jumia-batch-intent-v1:[0-9a-f]{64}$/);

export const jumiaBatchIntentRequestSchema = references.extend({
  digest,
  idempotencyKey: z
    .string()
    .min(8)
    .max(200)
    .refine((key) => key === key.trim() && !/[\p{Cc}]/u.test(key)),
});

const boundedText = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((value) => value === value.trim());

const sourceIntent = references.extend({
  businessClientCode: boundedText(128),
  productIds: z.array(z.uuid()).min(1).max(500),
  sourceVersions: z
    .array(
      z.strictObject({
        productId: z.uuid(),
        sourceVersion: z.string().regex(/^[0-9a-f]{64}$/),
      })
    )
    .min(1)
    .max(500),
  items: z
    .array(
      z.strictObject({
        productId: z.uuid(),
        variantId: z.uuid().nullable(),
        parentSku: boundedText(512),
        sellerSku: boundedText(512),
        jumiaCategoryCode: boundedText(128),
        // The source-only preflight claim requires an empty mapping intent.
        mappingIntent: z.strictObject({}),
      })
    )
    .min(1)
    .max(2000),
});

export const jumiaBatchIntentProofSchema = z
  .strictObject({
    scope: z.literal('exact-selection'),
    digest,
    expiresAt: z.iso.datetime({ offset: true }),
    selectionProductCount: z.number().int().min(1).max(500),
    intent: sourceIntent,
  })
  .refine(({ selectionProductCount, intent }) => {
    const productIds = new Set(intent.productIds);
    const versionIds = new Set(
      intent.sourceVersions.map(({ productId }) => productId)
    );
    const itemProducts = new Set(
      intent.items.map(({ productId }) => productId)
    );
    const itemKeys = new Set(
      intent.items.map(
        ({ productId, variantId }) => `${productId}:${variantId}`
      )
    );
    const sellerSkus = new Set(intent.items.map(({ sellerSku }) => sellerSku));
    return (
      productIds.size === selectionProductCount &&
      productIds.size === intent.productIds.length &&
      productIds.size === versionIds.size &&
      versionIds.size === intent.sourceVersions.length &&
      productIds.size === itemProducts.size &&
      itemKeys.size === intent.items.length &&
      sellerSkus.size === intent.items.length &&
      intent.productIds.every(
        (id) => versionIds.has(id) && itemProducts.has(id)
      )
    );
  });

export const jumiaBatchIntentRpcRowSchema = z.strictObject({
  batch_id: z.uuid(),
  status: z.enum([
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
  ]),
  total_items: z.number().int().min(1).max(2000),
  replayed: z.boolean(),
});

export type JumiaBatchIntentReferences = z.infer<typeof references>;
export type JumiaBatchIntentProof = z.infer<typeof jumiaBatchIntentProofSchema>;
