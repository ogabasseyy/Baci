import 'server-only';
import { JumiaProductsResponseSchema } from '@/schemas/jumia/catalog';
import {
  canonicalCreateProviderId,
  type JumiaCreateCatalogCheckpoint,
  type JumiaCreateCatalogIdentity,
  type JumiaCreateUnresolvedReason,
  MAX_CREATE_SCAN_PRODUCTS,
  MAX_CREATE_SCAN_VARIATIONS,
  type JumiaCreateSettlementWork as Work,
} from '@/schemas/jumia/create-settlement-work';
import { jumiaPreflightCursorSchema } from '@/schemas/jumia/preflight-cursor';
import type {
  JumiaCreateSettlementEvidence,
  JumiaCreateSettlementReading,
} from './jumia-create-settlement';
import { createSellerSkuHash } from './jumia-create-settlement-witnesses';

type CatalogObservation = Extract<
  JumiaCreateSettlementEvidence,
  { kind: 'catalog' }
>;
type HeldCensus = Extract<
  JumiaCreateSettlementEvidence,
  { kind: 'catalog-hold' }
>;
type Hold = { kind: 'hold'; reason: JumiaCreateUnresolvedReason };
type CatalogEvidence =
  | Hold
  | { kind: 'held-census'; evidence: HeldCensus }
  | ({
      evidence: CatalogObservation;
    } & (
      | {
          kind: 'continue';
          token: string;
          candidate: JumiaCreateCatalogIdentity | null;
        }
      | { kind: 'matched'; candidate: JumiaCreateCatalogIdentity }
      | { kind: 'not-found' }
    ));

function hold(reason: JumiaCreateUnresolvedReason): Hold {
  return { kind: 'hold', reason };
}

/** Only complete, bounded, wholly in-shop pages supply census facts. Verify
 * the entire page before applying per-SKU qualification or scan limits so
 * the first invalid candidate cannot hide a contradictory sibling identity. */
export function evaluateCreateCatalogPage(
  work: Work,
  checkpoint: JumiaCreateCatalogCheckpoint,
  item: Work['items'][number],
  feedProductId: string | null,
  reading: JumiaCreateSettlementReading
): CatalogEvidence {
  if (reading.status !== 200) return hold('catalog-unavailable');
  if (
    reading.complete !== true ||
    reading.hasContentRange !== false ||
    reading.body === null ||
    typeof reading.body !== 'object' ||
    !('products' in reading.body) ||
    !Array.isArray(reading.body.products)
  )
    return hold('catalog-invalid');
  if (reading.body.products.length > MAX_CREATE_SCAN_PRODUCTS)
    return hold('catalog-incomplete');
  const parsed = JumiaProductsResponseSchema.safeParse(reading.body);
  if (!parsed.success) return hold('catalog-invalid');

  const { products, nextToken, isLastPage } = parsed.data;
  const variationCount = products.reduce(
    (sum, product) => sum + product.variations.length,
    0
  );
  if (variationCount > MAX_CREATE_SCAN_VARIATIONS)
    return hold('catalog-incomplete');
  if (
    products.some(
      (product) =>
        !canonicalCreateProviderId.safeParse(product.id).success ||
        product.variations.some(
          (variation) =>
            !canonicalCreateProviderId.safeParse(variation.id).success ||
            !variation.sellerSku.isWellFormed() ||
            variation.sellerSku.includes('\0')
        )
    )
  )
    return hold('catalog-invalid');
  const { shopId, businessClientCode } = work.scope;
  if (products.some((product) => product.shop.id !== shopId))
    return hold('catalog-conflict');

  const productIds = products
    .filter(({ variations }) => variations.length > 0)
    .map(({ id }) => id);
  const witnesses = products.flatMap((product) =>
    product.variations.map((variation) => ({
      productId: product.id,
      variationId: variation.id,
      sellerSkuSha256: createSellerSkuHash(variation.sellerSku),
    }))
  );
  const variationIds = witnesses.map(({ variationId }) => variationId);
  const holdCensus = (reason: HeldCensus['reason']): CatalogEvidence =>
    witnesses.length
      ? {
          kind: 'held-census',
          evidence: {
            kind: 'catalog-hold',
            shopId,
            reason,
            productIds,
            witnesses,
          },
        }
      : hold(reason);

  // An empty product prevents positive coverage, but does not erase facts
  // observed on other products. The held census lists only witnessed IDs.
  if (productIds.length !== products.length)
    return holdCensus('catalog-conflict');

  const scanProducts = [...checkpoint.seenProductIds, ...productIds];
  const scanVariations = [...checkpoint.seenVariationIds, ...variationIds];
  if (
    scanProducts.length > MAX_CREATE_SCAN_PRODUCTS ||
    scanVariations.length > MAX_CREATE_SCAN_VARIATIONS ||
    (isLastPage
      ? nextToken !== null
      : !jumiaPreflightCursorSchema.safeParse(nextToken).success ||
        (nextToken !== null && checkpoint.tokens.includes(nextToken)))
  )
    return holdCensus('catalog-incomplete');
  if (
    new Set(scanProducts).size !== scanProducts.length ||
    new Set(scanVariations).size !== scanVariations.length
  )
    return holdCensus('catalog-conflict');

  const rows: CatalogObservation['rows'][number][] = [];
  let candidate = checkpoint.candidate;
  for (const product of products) {
    for (const variation of product.variations) {
      if (variation.sellerSku !== item.sellerSku) continue;
      if (
        candidate ||
        (feedProductId !== null && product.id !== feedProductId) ||
        product.parentSku !== item.parentSku ||
        variation.variation !== item.variation
      )
        return holdCensus('catalog-conflict');
      const clients = variation.businessClients.filter(
        ({ code }) => code === businessClientCode
      );
      if (
        clients.length !== 1 ||
        clients[0]?.countryCode !== work.scope.countryCode ||
        clients[0]?.status === 'DELETED'
      )
        return holdCensus('catalog-conflict');
      candidate = { productId: product.id, variationId: variation.id };
      rows.push({
        ...candidate,
        shopId,
        parentSku: product.parentSku,
        variation: variation.variation,
        sellerSku: variation.sellerSku,
        businessClientCode,
        countryCode: work.scope.countryCode,
      });
    }
  }
  const evidence = {
    kind: 'catalog',
    nextToken,
    rows,
    productIds,
    variationIds,
    witnesses,
  } as const;
  if (!isLastPage && nextToken !== null)
    return { kind: 'continue', token: nextToken, candidate, evidence };
  return candidate
    ? { kind: 'matched', candidate, evidence }
    : { kind: 'not-found', evidence };
}
