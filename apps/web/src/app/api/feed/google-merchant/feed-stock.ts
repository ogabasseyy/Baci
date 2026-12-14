import {
  resolveCatalogProductAvailability,
  resolveCatalogVariantAvailability,
  resolveOfferAllocatableStock,
  type VariantInventoryLike,
} from '@baci/shared/lib';
import { FEED_CONSTANTS } from './feed-constants';
import type { FeedOffer, FeedProduct } from './feed-types';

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

/**
 * Resolves feed stock for a condition offer (`product_offers`).
 * Unlike ordinary variants, finite condition-offer allocations bind even when
 * the parent product uses `continue`, `serialized_then_unlimited`, or
 * `manage_stock = false` (`resolveOfferAllocatableStock`).
 */
export function getFeedConditionOfferStockCount(
  product: FeedProduct,
  offer: Pick<FeedOffer, 'stock_quantity'>
): number {
  const baseAvailability = resolveCatalogProductAvailability(product);
  if (baseAvailability.mode === 'inactive') {
    return 0;
  }

  const rawParentStock = Number(product.stock_quantity ?? product.stock ?? 0);
  const strictCapUnits = Number.isFinite(rawParentStock)
    ? Math.max(0, Math.trunc(rawParentStock))
    : 0;
  const hasExplicitOfferScalar =
    offer.stock_quantity !== null && offer.stock_quantity !== undefined;

  if (!hasExplicitOfferScalar && baseAvailability.sellWhenOutOfStock) {
    return FEED_CONSTANTS.UNLIMITED_STOCK_QUANTITY;
  }

  const allocatable = resolveOfferAllocatableStock(offer.stock_quantity, {
    effective_policy: product.effective_policy,
    inventory_tracking_policy: product.inventory_tracking_policy,
    availableUnits: product.available_units ?? strictCapUnits,
    parentStock: 0,
  });

  if (allocatable === null) {
    return baseAvailability.sellWhenOutOfStock
      ? FEED_CONSTANTS.UNLIMITED_STOCK_QUANTITY
      : 0;
  }

  return Math.max(0, allocatable);
}
