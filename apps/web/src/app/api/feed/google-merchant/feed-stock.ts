import {
  resolveCatalogProductAvailability,
  resolveCatalogVariantAvailability,
  type VariantInventoryLike,
} from '@baci/shared/lib/product-inventory';
import { FEED_CONSTANTS } from './feed-constants';
import type { FeedProduct } from './feed-types';

export function getFeedStockCount(
  product: FeedProduct,
  option?: VariantInventoryLike
): number {
  const resolved = option
    ? resolveCatalogVariantAvailability(product, option, {
        missingVariantStockPolicy: 'zero',
      })
    : resolveCatalogProductAvailability(product);

  if (resolved.sellWhenOutOfStock) {
    return FEED_CONSTANTS.UNLIMITED_STOCK_QUANTITY;
  }

  return resolved.publicQuantity ?? 0;
}
