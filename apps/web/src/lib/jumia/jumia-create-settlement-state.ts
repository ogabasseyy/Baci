import 'server-only';
import { Buffer } from 'node:buffer';
import { z } from 'zod';
import { jumiaPreflightCursorSchema } from '@/schemas/jumia/preflight-cursor';

export const MAX_CREATE_FEED_READS = 3;
export const MAX_CREATE_CATALOG_READS = 8;
export const MAX_CREATE_FEED_ITEMS = 1_000;
export const MAX_CREATE_SCAN_PRODUCTS = 256;
export const MAX_CREATE_SCAN_VARIATIONS = 512;
export const MAX_CREATE_WITNESSES = 1_024;

// The store uses the same canonical UUID domain for provider observations.
// Reject ambiguous spellings instead of modifying the provider wire identity.
export const canonicalCreateProviderId = z
  .string()
  .length(36)
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u
  );

function wireText(maxBytes: number) {
  return z
    .string()
    .refine(
      (value) =>
        value.length <= maxBytes &&
        value.trim().length > 0 &&
        !value.includes('\0') &&
        value.isWellFormed() &&
        Buffer.byteLength(value, 'utf8') <= maxBytes
    );
}

const sellerSku = wireText(512);
const itemFields = { itemId: z.uuid(), sellerSku };
const expectedItem = z.strictObject({
  ...itemFields,
  parentSku: wireText(512),
  variation: wireText(2048),
});
const catalogId = z.strictObject({
  productId: canonicalCreateProviderId,
  variationId: canonicalCreateProviderId,
});
const catalogWitness = catalogId.extend({
  sellerSkuSha256: z
    .string()
    .length(64)
    .regex(/^[0-9a-f]{64}$/u),
});
const productHint = { feedProductId: canonicalCreateProviderId.nullable() };
const pending = z.strictObject({
  ...itemFields,
  ...productHint,
  kind: z.literal('pending'),
});
const matched = z.strictObject({
  ...itemFields,
  ...productHint,
  ...catalogId.shape,
  kind: z.literal('matched'),
});
const created = z.strictObject({
  ...itemFields,
  ...catalogId.shape,
  kind: z.literal('created'),
});
const rejected = z.strictObject({ ...itemFields, kind: z.literal('rejected') });
const reason = z.enum([
  'feed-unavailable',
  'feed-invalid',
  'feed-not-terminal',
  'feed-incomplete',
  'feed-unsupported',
  'catalog-unavailable',
  'catalog-invalid',
  'catalog-conflict',
  'catalog-incomplete',
  'not-found',
  'read-budget',
]);
const unresolved = z.strictObject({
  ...itemFields,
  ...productHint,
  kind: z.literal('unresolved'),
  reason,
});
const revision = z
  .int()
  .nonnegative()
  .max(
    2 *
      (MAX_CREATE_FEED_READS +
        MAX_CREATE_CATALOG_READS * MAX_CREATE_FEED_ITEMS) +
      MAX_CREATE_FEED_ITEMS +
      1
  );
const displayRows = z.discriminatedUnion('kind', [
  created,
  rejected,
  unresolved,
]);
const evaluatedRows = z.discriminatedUnion('kind', [
  pending,
  matched,
  rejected,
  unresolved,
]);

const feedCheckpoint = z.strictObject({
  stage: z.literal('feed'),
  revision,
  spent: z.int().nonnegative().max(MAX_CREATE_FEED_READS),
  issue: reason.nullable(),
});
const catalogCheckpoint = z.strictObject({
  stage: z.literal('catalog'),
  revision,
  // Spent is incremented *before* a physical read, including lost acks.
  spent: z.int().nonnegative().max(MAX_CREATE_CATALOG_READS),
  tokens: z.array(jumiaPreflightCursorSchema).max(MAX_CREATE_CATALOG_READS - 1),
  candidate: catalogId.nullable(),
  seenProductIds: z
    .array(canonicalCreateProviderId)
    .max(MAX_CREATE_SCAN_PRODUCTS),
  seenVariationIds: z
    .array(canonicalCreateProviderId)
    .max(MAX_CREATE_SCAN_VARIATIONS),
  witnesses: z.array(catalogWitness).max(MAX_CREATE_WITNESSES),
  rows: z.array(evaluatedRows).min(1).max(MAX_CREATE_FEED_ITEMS),
});
const finishedCheckpoint = z.strictObject({
  stage: z.literal('finished'),
  revision,
  rows: z.array(displayRows).min(1).max(MAX_CREATE_FEED_ITEMS),
});
const checkpointSchema = z.discriminatedUnion('stage', [
  feedCheckpoint,
  catalogCheckpoint,
  finishedCheckpoint,
]);

const scope = z.strictObject({
  merchantId: z.uuid(),
  integrationId: z.uuid(),
  authorizationId: z.uuid(),
  grantRevision: z.string().regex(/^[1-9][0-9]{0,18}$/u),
  environment: z.enum(['production', 'staging']),
  shopId: z.uuid(),
  businessClientCode: wireText(256).refine(
    (value) =>
      value.trim() === value &&
      !/[\p{Cc}\p{Cs}]/u.test(value) &&
      !['default', 'oauth'].includes(value.toLowerCase())
  ),
  countryCode: z.literal('NG'),
  localCurrency: z.literal('NGN'),
});

export const createSettlementWorkSchema = z
  .strictObject({
    scope,
    batchId: z.uuid(),
    epochId: z.uuid(),
    feedGroupId: z.uuid(),
    attemptId: z.uuid(),
    feedId: z.uuid(),
    generation: z.string().regex(/^[1-9][0-9]{0,18}$/u),
    expiresAt: z.int().positive(),
    items: z.array(expectedItem).min(1).max(MAX_CREATE_FEED_ITEMS),
    checkpoint: checkpointSchema,
  })
  .refine(({ items, checkpoint }) => {
    if (
      new Set(items.map((item) => item.itemId)).size !== items.length ||
      new Set(items.map((item) => item.sellerSku)).size !== items.length
    )
      return false;
    if (checkpoint.stage === 'feed')
      return checkpoint.spent <= checkpoint.revision;
    if (
      checkpoint.rows.length !== items.length ||
      checkpoint.rows.some(
        (row, index) =>
          row.itemId !== items[index]?.itemId ||
          row.sellerSku !== items[index]?.sellerSku
      )
    )
      return false;
    if (checkpoint.stage === 'finished') return true;
    const firstPending = checkpoint.rows.findIndex(
      (row) => row.kind === 'pending'
    );
    return (
      firstPending >= 0 &&
      checkpoint.rows
        .slice(firstPending)
        .every((row) => row.kind === 'pending' || row.kind === 'rejected') &&
      checkpoint.tokens.length <= checkpoint.spent &&
      new Set(checkpoint.tokens).size === checkpoint.tokens.length &&
      new Set(checkpoint.seenProductIds).size ===
        checkpoint.seenProductIds.length &&
      new Set(checkpoint.seenVariationIds).size ===
        checkpoint.seenVariationIds.length &&
      (checkpoint.tokens.length > 0 ||
        (!checkpoint.seenProductIds.length &&
          !checkpoint.seenVariationIds.length)) &&
      (!checkpoint.candidate ||
        (checkpoint.tokens.length > 0 &&
          checkpoint.seenProductIds.includes(checkpoint.candidate.productId) &&
          checkpoint.seenVariationIds.includes(
            checkpoint.candidate.variationId
          )))
    );
  });

export type JumiaCreateSettlementWork = z.infer<
  typeof createSettlementWorkSchema
>;
export type JumiaCreateCheckpoint = z.infer<typeof checkpointSchema>;
export type JumiaCreateCatalogCheckpoint = z.infer<typeof catalogCheckpoint>;
export type JumiaCreateEvaluatedRow = z.infer<typeof evaluatedRows>;
export type JumiaCreateResultRow = z.infer<typeof displayRows>;
export type JumiaCreateUnresolvedReason = z.infer<typeof reason>;
export type JumiaCreateCatalogIdentity = z.infer<typeof catalogId>;
export type JumiaCreateCatalogWitness = z.infer<typeof catalogWitness>;

export function initialJumiaCreateCheckpoint(): JumiaCreateCheckpoint {
  return { stage: 'feed', revision: 0, spent: 0, issue: null };
}

export function unresolvedJumiaCreateItem(
  item: z.infer<typeof expectedItem>,
  reason: JumiaCreateUnresolvedReason,
  feedProductId: string | null = null
): z.infer<typeof unresolved> {
  return {
    kind: 'unresolved',
    itemId: item.itemId,
    sellerSku: item.sellerSku,
    reason,
    feedProductId,
  };
}
