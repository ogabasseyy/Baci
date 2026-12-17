import type { PendingFeedMapping } from '@/lib/jumia/jumia-feed-reconciliation-batch';
import {
  isAcceptedFeedStatus,
  isFailedFeedStatus,
} from '@/lib/jumia/jumia-feed-status-normalization';
import type { JumiaFeedDetailsResponse } from '@/schemas/jumia';

/** Project only a feed observation, never QC, product identity or raw details. */
export function describeFeedObservation(
  feed: JumiaFeedDetailsResponse,
  feedId: string,
  mappings: PendingFeedMapping[]
): 'COMPLETED' | 'PARTIAL' | 'REJECTED' | 'UNVERIFIED' {
  if (
    feed.feedSid !== feedId ||
    feed.feedType !== 'ProductCreate' ||
    feed.feedSource !== 'API'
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
    const productSid = item.productSid?.trim();
    if (
      !item.sellerSKU.trim() ||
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
  return mappings.every(
    ({ jumia_seller_sku }) =>
      jumia_seller_sku !== null && skus.has(jumia_seller_sku)
  )
    ? 'COMPLETED'
    : 'UNVERIFIED';
}
