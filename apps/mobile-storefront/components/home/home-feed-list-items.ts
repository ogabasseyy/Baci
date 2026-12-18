import type { Product } from '@/types/product';
import type { HomeFeedListItem } from './home-feed-list.types';

/** Insert the inline feed slot after 3 two-column rows (6 products). */
const IN_FEED_AD_BREAK_COUNT = 6;

export function buildHomeFeedItems(
  products: Product[],
  hasMore: boolean,
  feedResetKey: string,
  includeInFeedAd = false
): HomeFeedListItem[] {
  const items: HomeFeedListItem[] = [];
  const adInsertionIndex =
    products.length >= IN_FEED_AD_BREAK_COUNT
      ? IN_FEED_AD_BREAK_COUNT
      : products.length;

  products.forEach((product, productIndex) => {
    items.push({
      kind: 'product',
      product,
      ...(includeInFeedAd ? { columnIndex: productIndex % 2 } : {}),
    });
    if (includeInFeedAd && productIndex + 1 === adInsertionIndex) {
      items.push({
        kind: 'in-feed-ad',
        id: `home-feed-in-feed-ad-${feedResetKey}`,
      });
    }
  });

  if (products.length > 0 && hasMore) {
    items.push({
      kind: 'product-list-end',
      id: `home-feed-product-list-end-${feedResetKey}`,
    });
  }
  return items;
}
