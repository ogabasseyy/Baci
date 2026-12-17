import 'server-only';
import {
  canonicalCreateProviderId,
  type JumiaCreateEvaluatedRow,
  type JumiaCreateSettlementWork,
  type JumiaCreateUnresolvedReason,
  MAX_CREATE_FEED_ITEMS,
} from '@/schemas/jumia/create-settlement-work';
import { JumiaFeedDetailsResponseSchema } from '@/schemas/jumia/feeds';
import type {
  JumiaCreateSettlementEvidence,
  JumiaCreateSettlementReading,
} from './jumia-create-settlement';

type Work = JumiaCreateSettlementWork;
type Reading = JumiaCreateSettlementReading;
type FeedObservation = Extract<JumiaCreateSettlementEvidence, { kind: 'feed' }>;
type Hold = { kind: 'hold'; reason: JumiaCreateUnresolvedReason };
type FeedEvidence =
  | Hold
  | {
      kind: 'covered';
      rows: JumiaCreateEvaluatedRow[];
      evidence: FeedObservation;
    };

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
