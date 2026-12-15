import {
  type ProductInventoryLike,
  type ResolvedCatalogAvailability,
  resolveCatalogVariantAvailability,
  type VariantInventoryLike,
} from '@baci/shared/lib/product-inventory';

function isNonNegativeFiniteNumber(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

export function hasInvalidMcpTrackedStock({
  product,
  effectiveProduct,
  baseAvailability,
  variants,
  conditionOffers,
}: {
  product: {
    manage_stock?: boolean | null;
    has_variants?: boolean | null;
    has_condition_offers?: boolean | null;
    stock_quantity?: number | null;
  };
  effectiveProduct: ProductInventoryLike;
  baseAvailability: ResolvedCatalogAvailability;
  variants: VariantInventoryLike[];
  conditionOffers: Array<{ stock_quantity: number }>;
}): boolean {
  if (product.manage_stock !== true || baseAvailability.sellWhenOutOfStock) {
    return false;
  }

  const baseHasSerializedUnits = isNonNegativeFiniteNumber(
    effectiveProduct.available_units
  );
  if (
    product.has_variants !== true &&
    product.has_condition_offers !== true &&
    !baseHasSerializedUnits &&
    !isNonNegativeFiniteNumber(product.stock_quantity)
  ) {
    return true;
  }

  const variantStockMissing = variants.some((variant) => {
    const resolved = resolveCatalogVariantAvailability(
      effectiveProduct,
      variant,
      { missingVariantStockPolicy: 'zero' }
    );
    if (resolved.sellWhenOutOfStock) {
      return false;
    }
    const policy =
      variant.effective_policy ??
      variant.inventory_tracking_policy ??
      effectiveProduct.effective_policy ??
      effectiveProduct.inventory_tracking_policy;
    if (
      policy === 'serialized_strict' &&
      isNonNegativeFiniteNumber(variant.available_units)
    ) {
      return false;
    }
    return !isNonNegativeFiniteNumber(variant.stock_quantity);
  });

  if (variantStockMissing) {
    return true;
  }

  return conditionOffers.some((offer) => !Number.isFinite(offer.stock_quantity));
}
