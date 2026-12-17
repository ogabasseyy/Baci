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
    .refine(
      (value) => value === value.trim() && !/[\p{Cc}\p{Cs}]/u.test(value)
    );

const placeholderDestinations = new Set([
  'oauth',
  'default',
  'unknown',
  'null',
  'undefined',
]);
const destinationIdentity = (max: number) =>
  boundedText(max).refine(
    (value) => !placeholderDestinations.has(value.toLowerCase())
  );
const maxShopIdBytes = 256;
const maxProducts = 500;
const maxItems = 2000;
const sku = boundedText(512).refine(
  (value) => new TextEncoder().encode(value).length <= 512
);

const sourceIntent = references.extend({
  businessClientCode: destinationIdentity(128),
  productIds: z.array(z.uuid()).min(1).max(maxProducts),
  sourceVersions: z
    .array(
      z.strictObject({
        productId: z.uuid(),
        sourceVersion: z.string().regex(/^[0-9a-f]{64}$/),
      })
    )
    .min(1)
    .max(maxProducts),
  items: z
    .array(
      z.strictObject({
        productId: z.uuid(),
        variantId: z.uuid().nullable(),
        parentSku: sku,
        sellerSku: sku,
        jumiaCategoryCode: boundedText(128),
        // The source-only preflight claim requires an empty mapping intent.
        mappingIntent: z.strictObject({}),
      })
    )
    .min(1)
    .max(maxItems),
});

export const jumiaExactBatchEvidenceSchema = z.strictObject({
  scope: z.literal('exact-selection'),
  // The resolver must supply the exact destination outside the legacy RPC input.
  shopId: destinationIdentity(maxShopIdBytes).refine(
    (value) => new TextEncoder().encode(value).length <= maxShopIdBytes
  ),
  countryCode: z.literal('NG'),
  expiresAt: z.iso.datetime({ offset: true }),
  selectionProductCount: z.number().int().min(1).max(maxProducts),
  selectionItemCount: z.number().int().min(1).max(maxItems),
  intent: sourceIntent,
});

export function hasCompleteJumiaBatchEvidence({
  selectionProductCount,
  selectionItemCount,
  intent,
}: z.infer<typeof jumiaExactBatchEvidenceSchema>) {
  const productIds = new Set(intent.productIds);
  const versionIds = new Set(
    intent.sourceVersions.map(({ productId }) => productId)
  );
  if (
    productIds.size !== selectionProductCount ||
    productIds.size !== intent.productIds.length ||
    versionIds.size !== productIds.size ||
    versionIds.size !== intent.sourceVersions.length ||
    !intent.productIds.every((id) => versionIds.has(id)) ||
    intent.items.length !== selectionItemCount
  ) {
    return false;
  }

  const productsWithItems = new Map<string, boolean>();
  const variantIds = new Set<string>();
  const sellerSkus = new Set<string>();
  for (const { productId, variantId, sellerSku } of intent.items) {
    const hasVariant = variantId !== null;
    if (
      !productIds.has(productId) ||
      sellerSkus.has(sellerSku) ||
      (productsWithItems.has(productId) &&
        (!hasVariant || !productsWithItems.get(productId))) ||
      (hasVariant && variantIds.has(variantId))
    ) {
      return false;
    }
    productsWithItems.set(productId, hasVariant);
    if (hasVariant) variantIds.add(variantId);
    sellerSkus.add(sellerSku);
  }
  return productsWithItems.size === productIds.size;
}

export const jumiaBatchIntentProofSchema = jumiaExactBatchEvidenceSchema
  .extend({ digest })
  .refine(hasCompleteJumiaBatchEvidence);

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
  total_items: z.number().int().min(1).max(maxItems),
  replayed: z.boolean(),
});

export type JumiaBatchIntentReferences = z.infer<typeof references>;
export type JumiaBatchIntentProof = z.infer<typeof jumiaBatchIntentProofSchema>;
