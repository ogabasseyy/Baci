import {
  buildInactiveAvailability,
  buildTrackedStrictAvailability,
  buildTrackedUnlimitedAvailability,
  buildUnmanagedAvailability,
  isInactiveProductStatus,
  isManagedFlag,
  resolveEffectiveTrackingPolicy,
  toFiniteInteger,
  toOptionalNonNegativeInteger,
} from './catalog-availability-internals';
import type {
  CatalogAvailabilityOptions,
  ProductInventoryLike,
  ResolvedCatalogAvailability,
  VariantInventoryLike,
} from './product-inventory-types';

function computeParentStock(
  product: Pick<ProductInventoryLike, 'stock' | 'stock_quantity'>
): number {
  const stockQuantity = Math.max(
    0,
    toFiniteInteger(product.stock_quantity) ?? 0
  );
  const legacyStock = Math.max(0, toFiniteInteger(product.stock) ?? 0);

  if (product.stock_quantity == null) {
    return legacyStock;
  }

  if (stockQuantity === 0 && legacyStock > 0) {
    return legacyStock;
  }

  return stockQuantity;
}

/**
 * Canonical single-source-of-truth resolver for variant/offer-level availability.
 */
export function resolveCatalogVariantAvailability(
  parent: ProductInventoryLike,
  variant: VariantInventoryLike,
  options?: CatalogAvailabilityOptions
): ResolvedCatalogAvailability {
  const parentStock = computeParentStock(parent);
  const fallbackParentStock =
    options?.missingVariantStockPolicy === 'zero' ? 0 : parentStock;
  const variantScalar = toOptionalNonNegativeInteger(variant.stock_quantity);
  const serializedUnits = toOptionalNonNegativeInteger(variant.available_units);
  const onHand = serializedUnits ?? variantScalar ?? fallbackParentStock;

  if (isInactiveProductStatus(parent.status)) {
    return buildInactiveAvailability(onHand);
  }

  if (typeof variant.is_purchasable === 'boolean') {
    if (!variant.is_purchasable) {
      return buildTrackedStrictAvailability(0, false);
    }
    const policy = resolveEffectiveTrackingPolicy(
      variant.effective_policy ?? variant.inventory_tracking_policy,
      parent.effective_policy ?? parent.inventory_tracking_policy
    );
    if (
      serializedUnits !== null &&
      serializedUnits <= 0 &&
      policy !== 'serialized_then_unlimited' &&
      policy !== 'continue'
    ) {
      return buildTrackedStrictAvailability(0, false);
    }
    if (
      policy === 'serialized_then_unlimited' ||
      policy === 'continue' ||
      (!isManagedFlag(parent.manage_stock, options) &&
        policy !== 'serialized_strict' &&
        policy !== 'deny' &&
        policy !== 'standard')
    ) {
      return buildUnmanagedAvailability(onHand);
    }
    if (onHand > 0) {
      return buildTrackedStrictAvailability(onHand, true);
    }
    // Lightweight projections (e.g. LCP / catalog cards) can emit
    // `is_purchasable: true` with legacy `stock_quantity: 0` when positive
    // serialized units exist in SQL without projecting `available_units`.
    // Keep purchasability true without fabricating a public unit count of 1
    // or contradicting `isPurchasable: true` with `publicQuantity: 0`.
    return buildTrackedUnlimitedAvailability(0, true);
  }

  const policy = resolveEffectiveTrackingPolicy(
    variant.effective_policy ?? variant.inventory_tracking_policy,
    parent.effective_policy ?? parent.inventory_tracking_policy
  );

  if (policy === 'serialized_then_unlimited' || policy === 'continue') {
    return buildTrackedUnlimitedAvailability(onHand, true);
  }

  if (policy === 'serialized_strict' || policy === 'deny') {
    const strictUnits = serializedUnits ?? variantScalar ?? 0;
    return buildTrackedStrictAvailability(strictUnits);
  }

  if (policy === 'standard') {
    const standardUnits = variantScalar ?? fallbackParentStock;
    return buildTrackedStrictAvailability(standardUnits);
  }

  if (!isManagedFlag(parent.manage_stock, options)) {
    return buildUnmanagedAvailability(onHand);
  }

  if (variantScalar !== null) {
    return buildTrackedStrictAvailability(variantScalar);
  }

  if (typeof variant.in_stock === 'boolean') {
    const fallbackUnits = variant.in_stock
      ? Math.max(1, fallbackParentStock)
      : 0;
    return buildTrackedStrictAvailability(fallbackUnits, variant.in_stock);
  }

  if (options?.missingVariantStockPolicy === 'zero') {
    return buildTrackedStrictAvailability(0);
  }

  const hasParentQuantitySignal =
    parent.stock !== undefined || parent.stock_quantity !== undefined;
  if (!hasParentQuantitySignal) {
    return buildTrackedStrictAvailability(1, true);
  }

  return buildTrackedStrictAvailability(parentStock);
}
