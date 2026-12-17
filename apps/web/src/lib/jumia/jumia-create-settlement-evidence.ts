import 'server-only';
import { JumiaProductsResponseSchema } from '@/schemas/jumia/catalog';
import { JumiaFeedDetailsResponseSchema } from '@/schemas/jumia/feeds';
import { jumiaPreflightCursorSchema } from '@/schemas/jumia/preflight-cursor';
import type {
  JumiaCreateSettlementEvidence,
  JumiaCreateSettlementReading,
} from './jumia-create-settlement';
import {
  canonicalCreateProviderId,
  type JumiaCreateCatalogCheckpoint,
  type JumiaCreateCatalogIdentity,
  type JumiaCreateEvaluatedRow,
  type JumiaCreateSettlementWork,
  type JumiaCreateUnresolvedReason,
  MAX_CREATE_FEED_ITEMS,
  MAX_CREATE_SCAN_PRODUCTS,
  MAX_CREATE_SCAN_VARIATIONS,
} from './jumia-create-settlement-state';
import { createSellerSkuHash } from './jumia-create-settlement-witnesses';

type Work = JumiaCreateSettlementWork;
type Reading = JumiaCreateSettlementReading;
type FeedObservation = Extract<JumiaCreateSettlementEvidence, { kind: 'feed' }>;
type CatalogObservation = Extract<
  JumiaCreateSettlementEvidence,
  { kind: 'catalog' }
>;
type Hold = { kind: 'hold'; reason: JumiaCreateUnresolvedReason };
type FeedEvidence =
  | Hold
  | {
      kind: 'covered';
      rows: JumiaCreateEvaluatedRow[];
      evidence: FeedObservation;
    };
type CatalogEvidence =
  | Hold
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

function fullBody(reading: Reading) {
  return reading.complete === true && reading.hasContentRange === false;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Do not import legacy fuzzy status normalization or infer terminality from a
 * successful POST, pending feed, feed-level error or an incomplete item list. */
export function evaluateOriginalCreateFeed(
  work: Work,
  reading: Reading
): FeedEvidence {
  if (reading.status !== 200) return hold('feed-unavailable');
  if (
    !fullBody(reading) ||
    !record(reading.body) ||
    !Array.isArray(reading.body.feedItems) ||
    reading.body.feedItems.length > MAX_CREATE_FEED_ITEMS
  )
    return hold('feed-invalid');
  const parsed = JumiaFeedDetailsResponseSchema.safeParse(reading.body);
  if (!parsed.success || parsed.data.feedSid !== work.feedId)
    return hold('feed-invalid');

  const { feedType, feedSource, status, total, completed, failed, feedItems } =
    parsed.data;
  // The repository's Vendor API fixtures pin ProductCreate and API. Do not
  // speculate about aliases used by other upload paths or legacy endpoints.
  if (feedType !== 'ProductCreate' || feedSource !== 'API')
    return hold('feed-unsupported');
  if (status !== 'COMPLETED' && status !== 'FAILED')
    return hold('feed-not-terminal');
  if (total !== work.items.length || feedItems.length !== total)
    return hold('feed-incomplete');

  const bySku = new Map(work.items.map((item) => [item.sellerSku, item]));
  const rows = new Map<string, JumiaCreateEvaluatedRow>();
  const observed = new Map<string, FeedObservation['rows'][number]>();
  let failures = 0;
  for (const item of feedItems) {
    const expected = bySku.get(item.sellerSKU);
    const failureClient = item.errors?.businessClients;
    if (
      !expected ||
      rows.has(expected.sellerSku) ||
      (item.status !== 'FAILED' && item.status !== 'COMPLETED') ||
      (item.productSid !== undefined &&
        !canonicalCreateProviderId.safeParse(item.productSid).success) ||
      (failureClient && failureClient.code !== work.scope.businessClientCode)
    )
      return hold('feed-invalid');
    const identity = { itemId: expected.itemId, sellerSku: expected.sellerSku };
    observed.set(expected.sellerSku, {
      sellerSku: expected.sellerSku,
      status: item.status,
      productId: item.productSid ?? null,
    });
    if (item.status === 'FAILED') {
      failures++;
      rows.set(expected.sellerSku, { ...identity, kind: 'rejected' });
    } else {
      if (
        item.errorMessage?.trim() ||
        item.errors?.globalMessages?.length ||
        failureClient?.messages.length
      )
        return hold('feed-invalid');
      rows.set(expected.sellerSku, {
        ...identity,
        kind: 'pending',
        feedProductId: item.productSid ?? null,
      });
    }
  }
  if (
    failed !== failures ||
    completed !== total - failures ||
    (status === 'FAILED' && failures === 0)
  )
    return hold('feed-incomplete');
  const ordered: JumiaCreateEvaluatedRow[] = [];
  const observedRows: FeedObservation['rows'][number][] = [];
  for (const item of work.items) {
    const row = rows.get(item.sellerSku);
    const observation = observed.get(item.sellerSku);
    if (!row || !observation) return hold('feed-incomplete');
    ordered.push(row);
    observedRows.push(observation);
  }
  return {
    kind: 'covered',
    rows: ordered,
    evidence: {
      kind: 'feed',
      feedId: parsed.data.feedSid,
      feedType,
      feedSource,
      status,
      total,
      completed,
      failed,
      rows: observedRows,
    },
  };
}

/** One page of a contiguous exact-SKU lookup. Even a unique match cannot be
 * finalized until every continuation has been followed to explicit EOF. */
export function evaluateCreateCatalogPage(
  work: Work,
  checkpoint: JumiaCreateCatalogCheckpoint,
  item: Work['items'][number],
  feedProductId: string | null,
  reading: Reading
): CatalogEvidence {
  if (reading.status !== 200) return hold('catalog-unavailable');
  if (
    !fullBody(reading) ||
    !record(reading.body) ||
    !Array.isArray(reading.body.products)
  )
    return hold('catalog-invalid');
  if (
    reading.body.products.length + checkpoint.seenProductIds.length >
    MAX_CREATE_SCAN_PRODUCTS
  )
    return hold('catalog-incomplete');
  const parsed = JumiaProductsResponseSchema.safeParse(reading.body);
  if (!parsed.success) return hold('catalog-invalid');

  const { products, nextToken, isLastPage } = parsed.data;
  if (
    isLastPage
      ? nextToken !== null
      : !jumiaPreflightCursorSchema.safeParse(nextToken).success ||
        (nextToken !== null && checkpoint.tokens.includes(nextToken))
  )
    return hold('catalog-incomplete');

  const clientCode = work.scope.businessClientCode;
  const seenProducts = new Set(checkpoint.seenProductIds);
  const seenVariations = new Set(checkpoint.seenVariationIds);
  const productIds: string[] = [];
  const variationIds: string[] = [];
  const witnesses: CatalogObservation['witnesses'][number][] = [];
  const rows: CatalogObservation['rows'][number][] = [];
  let candidate = checkpoint.candidate;
  for (const product of products) {
    if (!canonicalCreateProviderId.safeParse(product.id).success)
      return hold('catalog-invalid');
    if (
      product.shop.id !== work.scope.shopId ||
      product.variations.length === 0
    )
      return hold('catalog-conflict');
    // A product is a complete Retrieve Products row. Seeing an ID twice in
    // this scan is ambiguous even when the first row did not match the SKU.
    if (seenProducts.has(product.id)) return hold('catalog-conflict');
    seenProducts.add(product.id);
    productIds.push(product.id);
    for (const variation of product.variations) {
      if (!canonicalCreateProviderId.safeParse(variation.id).success)
        return hold('catalog-invalid');
      if (seenVariations.has(variation.id)) return hold('catalog-conflict');
      if (seenVariations.size >= MAX_CREATE_SCAN_VARIATIONS)
        return hold('catalog-incomplete');
      seenVariations.add(variation.id);
      variationIds.push(variation.id);
      witnesses.push({
        productId: product.id,
        variationId: variation.id,
        sellerSkuSha256: createSellerSkuHash(variation.sellerSku),
      });
      if (variation.sellerSku !== item.sellerSku) continue;
      if (
        candidate ||
        (feedProductId !== null && product.id !== feedProductId) ||
        product.parentSku !== item.parentSku ||
        variation.variation !== item.variation
      )
        return hold('catalog-conflict');
      const clients = variation.businessClients.filter(
        ({ code }) => code === clientCode
      );
      if (
        clients.length !== 1 ||
        clients[0]?.countryCode !== work.scope.countryCode ||
        clients[0]?.status === 'DELETED'
      )
        return hold('catalog-conflict');
      candidate = { productId: product.id, variationId: variation.id };
      rows.push({
        ...candidate,
        shopId: product.shop.id,
        parentSku: product.parentSku,
        variation: variation.variation,
        sellerSku: variation.sellerSku,
        businessClientCode: clientCode,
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
