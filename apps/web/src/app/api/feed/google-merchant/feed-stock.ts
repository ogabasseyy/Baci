import {
  resolveCatalogProductAvailability,
  resolveCatalogVariantAvailability,
  toGoogleListingCondition,
  type VariantInventoryLike,
} from '@baci/shared/lib';
import { FEED_CONSTANTS } from './feed-constants';
import type { FeedProduct } from './feed-types';

export function getFeedStockCount(
  product: FeedProduct,
  option?: VariantInventoryLike
): number {
  if (option) {
    const resolvedOption = resolveCatalogVariantAvailability(product, option, {
      missingVariantStockPolicy: 'zero',
    });
    if (resolvedOption.sellWhenOutOfStock) {
      return FEED_CONSTANTS.UNLIMITED_STOCK_QUANTITY;
    }
    return resolvedOption.publicQuantity ?? 0;
  }

  const resolvedProduct = resolveCatalogProductAvailability(product);
  if (resolvedProduct.mode === 'inactive') {
    return 0;
  }

  if (
    product.has_variants === true &&
    Array.isArray(product.variants) &&
    product.variants.length > 0
  ) {
    const parentCondition =
      toGoogleListingCondition(product.condition) ?? 'new';
    const hasDistinctConditionOffers =
      Array.isArray(product.offers) &&
      product.offers.some((offer) => {
        const offerCondition = toGoogleListingCondition(offer.condition);
        return Boolean(offerCondition) && offerCondition !== parentCondition;
      });
    const selectableVariants = product.variants.filter((variant) => {
      const candidate = variant as {
        is_selectable?: boolean | null;
        is_inventory_anchor?: boolean | null;
      };
      if (
        candidate.is_selectable === false ||
        candidate.is_inventory_anchor === true
      ) {
        return false;
      }
      if (!hasDistinctConditionOffers) {
        return true;
      }
      const variantCondition =
        toGoogleListingCondition(variant.condition) ?? parentCondition;
      return variantCondition === parentCondition;
    });

    if (selectableVariants.length > 0) {
      return selectableVariants.reduce(
        (maxCount, variant) =>
          Math.max(maxCount, getFeedStockCount(product, variant)),
        0
      );
    }
  }

  if (resolvedProduct.sellWhenOutOfStock) {
    return FEED_CONSTANTS.UNLIMITED_STOCK_QUANTITY;
  }

  return resolvedProduct.publicQuantity ?? 0;
}
