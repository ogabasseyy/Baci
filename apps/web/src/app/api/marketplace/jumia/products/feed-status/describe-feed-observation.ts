import type { PendingFeedMapping } from '@/lib/jumia/jumia-feed-reconciliation-batch';
import {
  isAcceptedFeedStatus,
  isFailedFeedStatus,
} from '@/lib/jumia/jumia-feed-status-normalization';
import type { JumiaFeedDetailsResponse } from '@/schemas/jumia';

function isExactIdentifier(value: string): boolean {
  return value.length > 0 && value === value.trim();
}

/** Project only a feed observation, never QC, product identity or raw details. */
export function describeFeedObservation(
  feed: JumiaFeedDetailsResponse,
  feedId: string,
  mappings: PendingFeedMapping[]
): 'COMPLETED' | 'PARTIAL' | 'REJECTED' | 'UNVERIFIED' {
  // A provider item cannot account for two distinct local mappings.
  const selectedSkus = new Set(
    mappings.map((mapping) => mapping.jumia_seller_sku)
  );
  if (
    selectedSkus.size === 0 ||
    selectedSkus.size !== mappings.length ||
    !isExactIdentifier(feedId) ||
    feed.feedSid !== feedId ||
    feed.feedType !== 'ProductCreate' ||
    feed.feedSource !== 'API' ||
    mappings.some(
      ({ jumia_seller_sku: sku }) => sku !== null && !isExactIdentifier(sku)
    ) ||
    feed.feedItems.some(
      ({ sellerSKU, productSid }) =>
        !isExactIdentifier(sellerSKU) ||
        (productSid !== undefined && !isExactIdentifier(productSid))
    )
  ) {
    return 'UNVERIFIED';
  }
  if (feed.completed > 0 && feed.failed > 0) return 'PARTIAL';
  if (isFailedFeedStatus(feed.status)) return 'REJECTED';
  if (!isAcceptedFeedStatus(feed.status)) return 'UNVERIFIED';
  if (feed.failed > 0) return 'REJECTED';
  if (
    !feed.total ||
    feed.completed !== feed.total ||
    feed.feedItems.length !== feed.total ||
    feed.errorMessage
  ) {
    return 'UNVERIFIED';
  }

  const skus = new Set<string>();
  const productSids = new Set<string>();
  for (const item of feed.feedItems) {
    const { productSid } = item;
    if (
      skus.has(item.sellerSKU) ||
      !productSid ||
      productSids.has(productSid) ||
      !isAcceptedFeedStatus(item.status) ||
      item.errorMessage ||
      item.errors
    ) {
      return 'UNVERIFIED';
    }
    skus.add(item.sellerSKU);
    productSids.add(productSid);
  }
  return [...selectedSkus].every((sku) => sku !== null && skus.has(sku))
    ? 'COMPLETED'
    : 'UNVERIFIED';
}
