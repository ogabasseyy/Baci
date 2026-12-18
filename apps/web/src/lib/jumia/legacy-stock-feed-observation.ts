import 'server-only';
import { Buffer } from 'node:buffer';
import { JumiaFeedDetailsResponseSchema } from '@/schemas/jumia/feeds';
import { parseBoundedUniqueJumiaJson } from './jumia-bounded-unique-json';

type LegacyReceipt = Readonly<{
  feedId: string;
  sellerSku: string;
  productId: string;
}>;

type FeedRead = Readonly<{
  status: number;
  hasContentRange: boolean;
  body:
    | Readonly<{ kind: 'read'; text: string }>
    | Readonly<{ kind: 'deadline' | 'malformed' }>;
}>;

type StockFeedObservation =
  | 'held'
  | 'provider-reported-completed'
  | 'provider-reported-failed';

// Match the existing bounded feed reader. Its EOF marker is transport metadata
// supplied by the caller; the byte and JSON structure limits are rechecked here.
const MAX_RESPONSE_BYTES = 1_048_576;

function isIdentity(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value === value.trim() &&
    !value.includes('\0') &&
    value.isWellFormed()
  );
}

/**
 * Map one recorded legacy receipt to a display status. The caller owns the
 * merchant/destination match, a fresh authenticated read for that receipt,
 * and bounded EOF. A legacy receipt is not a protected R3 attempt or lease.
 * No result proves stock application, permits writes, or releases a hold.
 */
export function observeLegacyStockFeed(
  expected: LegacyReceipt,
  read: FeedRead | null
): StockFeedObservation {
  if (
    read?.status !== 200 ||
    read.hasContentRange !== false ||
    read.body.kind !== 'read' ||
    !isIdentity(expected.feedId) ||
    !isIdentity(expected.sellerSku) ||
    !isIdentity(expected.productId)
  ) {
    return 'held';
  }
  const { text } = read.body;
  if (
    text.length > MAX_RESPONSE_BYTES ||
    Buffer.byteLength(text, 'utf8') > MAX_RESPONSE_BYTES
  ) {
    return 'held';
  }

  const decoded = parseBoundedUniqueJumiaJson(text);
  if (
    !decoded ||
    typeof decoded.body !== 'object' ||
    decoded.body === null ||
    // The feed schema would strip standard and malformed error envelope keys.
    Object.hasOwn(decoded.body, 'errors') ||
    Object.hasOwn(decoded.body, 'code') ||
    Object.hasOwn(decoded.body, 'data')
  ) {
    return 'held';
  }
  const parsed = JumiaFeedDetailsResponseSchema.safeParse(decoded.body);
  if (!parsed.success) return 'held';

  const feed = parsed.data;
  if (
    feed.feedSid !== expected.feedId ||
    feed.feedType !== 'STOCK_UPDATE' ||
    (feed.status !== 'COMPLETED' && feed.status !== 'FAILED') ||
    feed.errorMessage?.trim() ||
    feed.feedItems.length !== feed.total
  ) {
    return 'held';
  }

  const seenSkus = new Set<string>();
  const seenProductIds = new Set<string>();
  let failed = 0;
  let observation: StockFeedObservation = 'held';
  for (const item of feed.feedItems) {
    if (
      !isIdentity(item.sellerSKU) ||
      !isIdentity(item.productSid) ||
      (item.status !== 'COMPLETED' && item.status !== 'FAILED') ||
      item.errorMessage?.trim() ||
      item.errors !== undefined
    ) {
      return 'held';
    }

    // Treat case aliases as a conflict without changing exact target matching.
    const productId = item.productSid.toLowerCase();
    if (seenSkus.has(item.sellerSKU) || seenProductIds.has(productId)) {
      return 'held';
    }
    seenSkus.add(item.sellerSKU);
    seenProductIds.add(productId);

    if (item.status === 'FAILED') failed++;
    if (item.sellerSKU === expected.sellerSku) {
      if (item.productSid !== expected.productId) return 'held';
      observation =
        item.status === 'FAILED'
          ? 'provider-reported-failed'
          : 'provider-reported-completed';
    }
  }

  return feed.failed === failed &&
    feed.completed === feed.total - failed &&
    (feed.status !== 'FAILED' || failed > 0)
    ? observation
    : 'held';
}
