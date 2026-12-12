import 'server-only';
import { z } from 'zod';
import { lookup, sameScope } from './web-stock-target-proof-shapes';

const {
  lookupId: uuid,
  observationId: observationUuid,
  scope: operationalScope,
  marketplace,
  expiresAt,
  sellerSku,
} = lookup.shape;
const selection = z.strictObject({
  scope: operationalScope,
  marketplace,
  mappingId: uuid,
  sellerSku,
});
const observation = z.strictObject({
  leaseId: observationUuid,
  scope: operationalScope,
  shopId: uuid,
  orderCountries: z.tuple([marketplace.shape.countryCode]),
  stockMarketplace: marketplace,
  observedAt: z.int().positive(),
  expiresAt,
});
const issued = z.strictObject({
  status: z.literal('issued'),
  batchId: uuid,
  proofId: uuid,
  proofExpiresAt: expiresAt,
});
const accepted = z.strictObject({
  status: z.literal('accepted'),
  batchId: uuid,
  attemptId: uuid,
  feedId: uuid,
  observationId: observationUuid,
});
const mapping = z.strictObject({
  mappingId: uuid,
  sellerSku,
  id: uuid,
  stock: z.int().min(0).max(2_147_483_647),
});
const sendScope = z.strictObject({
  environment: z.enum(['staging', 'production']),
  merchantId: uuid,
  integrationId: uuid,
  shopId: uuid,
  marketplaceKey: marketplace.shape.marketplaceKey,
  connectionType: z.enum(['oauth', 'self_authorization']),
  grantRevision: z.string(),
});
const projected = z.strictObject({
  state: z.literal('new'),
  batchId: uuid,
  proofId: uuid,
  leaseId: uuid,
  authorityId: uuid,
  scope: sendScope,
  proofExpiresAt: expiresAt,
  expiresAt,
  // The 187000 issuer currently binds one selected mapping per batch.
  mappings: z.tuple([mapping]),
});
const sealed = z
  .object({ selected: selection, observation })
  .superRefine(({ selected, observation }, context) => {
    const { scope, marketplace } = selected;
    if (
      !sameScope(scope, observation.scope) ||
      observation.shopId !== scope.shopId ||
      observation.stockMarketplace.marketplaceKey !==
        marketplace.marketplaceKey ||
      observation.stockMarketplace.countryCode !== marketplace.countryCode ||
      observation.orderCountries[0] !== marketplace.countryCode ||
      (scope.connectionType === 'self_authorization' &&
        (scope.marketplaceKey !== marketplace.marketplaceKey ||
          scope.countryCode !== marketplace.countryCode)) ||
      observation.expiresAt <= observation.observedAt ||
      observation.expiresAt - observation.observedAt > 10_000
    )
      context.addIssue({
        code: 'custom',
        message: 'Stock observation mismatch',
      });
  });

export type JumiaStockLifecycleSelection = Readonly<z.infer<typeof selection>>;
export type JumiaStockLifecycleObservation = Readonly<
  Omit<z.infer<typeof observation>, 'orderCountries'> & {
    orderCountries: readonly [string];
  }
>;
export type JumiaIssuedStockReceipt = Readonly<z.infer<typeof issued>>;
export type JumiaAcceptedStockReceipt = Readonly<z.infer<typeof accepted>>;
export type JumiaStockLifecycleAuthority = Readonly<{
  selected: JumiaStockLifecycleSelection;
  observation: JumiaStockLifecycleObservation;
}>;
export type JumiaStockDispatch = JumiaStockLifecycleAuthority &
  Readonly<{ issued: JumiaIssuedStockReceipt }>;
export type JumiaStockReconciliation = JumiaStockLifecycleAuthority &
  Readonly<{
    accepted: JumiaAcceptedStockReceipt;
    previousLeaseId: string | null;
  }>;

/** Exact internal boundaries shared by the dormant send and reconciliation paths. */
export const jumiaStockLifecycleShapes = Object.freeze({
  sealed,
  issued,
  accepted,
  projected,
  mapping,
  uuid,
});
