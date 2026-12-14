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
} from './product-inventory-types';

function computeEffectiveProductStock(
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
 * Canonical single-source-of-truth resolver for product-level availability across
 * storefront UI, cart, mobile apps, JSON-LD, shopping feeds, and MCP/agent APIs.
 */
export function resolveCatalogProductAvailability(
  product: ProductInventoryLike,
  options?: CatalogAvailabilityOptions
): ResolvedCatalogAvailability {
  const effectiveStock = computeEffectiveProductStock(product);
  const policy = resolveEffectiveTrackingPolicy(
    product.effective_policy,
    product.inventory_tracking_policy
  );
  const usesSerializedUnits =
    policy === 'serialized_strict' || policy === 'serialized_then_unlimited';
  const availableUnits = usesSerializedUnits
    ? toOptionalNonNegativeInteger(product.available_units)
    : null;
  const onHand = availableUnits ?? effectiveStock;

  if (isInactiveProductStatus(product.status)) {
    return buildInactiveAvailability(onHand);
  }

  if (policy === 'serialized_then_unlimited' || policy === 'continue') {
    return buildTrackedUnlimitedAvailability(onHand, false);
  }

  if (policy === 'serialized_strict' || policy === 'deny') {
    return buildTrackedStrictAvailability(onHand);
  }

  if (policy === 'standard') {
    return buildTrackedStrictAvailability(effectiveStock);
  }

  if (!isManagedFlag(product.manage_stock, options)) {
    return buildUnmanagedAvailability(effectiveStock);
  }

  return buildTrackedStrictAvailability(effectiveStock);
}
