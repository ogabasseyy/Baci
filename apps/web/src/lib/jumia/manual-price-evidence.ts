import 'server-only';
import { JumiaProductsResponseSchema } from '@/schemas/jumia/catalog';
import { JumiaFeedDetailsResponseSchema } from '@/schemas/jumia/feeds';
import { matchesCanonicalManualUpdateReadback } from './canonical-manual-update-readback';

type Listing = Parameters<typeof matchesCanonicalManualUpdateReadback>[0];
export type ManualCatalogRead = Readonly<{
  requestCursor: string | null;
  observedAt: number;
  body: unknown;
}>;

function unambiguousProviderBody(body: unknown): boolean {
  return (
    typeof body === 'object' &&
    body !== null &&
    !Array.isArray(body) &&
    !Object.hasOwn(body, 'errors') &&
    !Object.hasOwn(body, 'code') &&
    !Object.hasOwn(body, 'data')
  );
}

export function isFreshManualRead(read: ManualCatalogRead) {
  const age = Date.now() - read.observedAt;
  return Number.isFinite(age) && age >= 0 && age < 15_000;
}

export function exactManualPrice(listing: Listing, read: ManualCatalogRead) {
  if (
    !isFreshManualRead(read) ||
    !unambiguousProviderBody(read.body) ||
    !matchesCanonicalManualUpdateReadback(listing, read)
  ) {
    return null;
  }
  const parsed = JumiaProductsResponseSchema.safeParse(read.body);
  if (!parsed.success) return null;
  const target = parsed.data.products[0]?.variations.find(
    (v) => v.id === listing.variationId
  );
  const client = target?.businessClients[0];
  const global = target?.globalPrice;
  // With no live semantics proof, limit the prepared shape to simple prices.
  // Never infer a global price or silently omit a live or scheduled sale.
  if (
    !client ||
    !global?.currency ||
    !/^[A-Z]{3}$/.test(global.currency) ||
    typeof global.value !== 'number' ||
    global.salePrice != null ||
    client.price.salePrice != null ||
    client.price.localCurrency !== 'NGN' ||
    typeof client.price.localValue !== 'number'
  )
    return null;
  return {
    globalPrice: { currency: global.currency, value: global.value },
    localValue: client.price.localValue,
  };
}

export function isSuccessfulManualPriceReceipt(
  feedId: string,
  listing: Listing,
  body: unknown
) {
  if (!unambiguousProviderBody(body)) return false;
  const result = JumiaFeedDetailsResponseSchema.safeParse(body);
  if (!result.success) return false;
  const feed = result.data;
  const [item] = feed.feedItems;
  return (
    feed.feedSid === feedId &&
    feed.feedType === 'PRICE_UPDATE' &&
    feed.status === 'COMPLETED' &&
    feed.total === 1 &&
    feed.completed === 1 &&
    feed.failed === 0 &&
    !feed.errorMessage?.trim() &&
    feed.feedItems.length === 1 &&
    item?.status === 'COMPLETED' &&
    item.sellerSKU === listing.sellerSku &&
    item.productSid === listing.productId &&
    !item.errorMessage?.trim() &&
    item.errors === undefined
  );
}
