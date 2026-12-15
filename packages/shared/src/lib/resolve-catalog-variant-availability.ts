import { catalogAvailabilityInternals } from './catalog-availability-internals';
import type {
  CatalogAvailabilityOptions,
  ProductInventoryLike,
  ResolvedCatalogAvailability,
  VariantInventoryLike,
} from './product-inventory-types';

const {
  buildInactiveAvailability,
  buildProjectedPurchasableTrackedAvailability,
  buildTrackedStrictAvailability,
  buildTrackedUnlimitedAvailability,
  buildUnmanagedAvailability,
  computeLegacyCompatibleScalarStock,
  isInactiveProductStatus,
  isManagedFlag,
  resolveEffectiveTrackingPolicy,
  toOptionalNonNegativeInteger,
} = catalogAvailabilityInternals;

export function resolveCatalogVariantAvailability(
  parent: ProductInventoryLike,
  variant: VariantInventoryLike,
  options?: CatalogAvailabilityOptions
): ResolvedCatalogAvailability {
  const parentStock = computeLegacyCompatibleScalarStock(parent);
  const fallbackParentStock =
    options?.missingVariantStockPolicy === 'zero' ? 0 : parentStock;
  const policy = resolveEffectiveTrackingPolicy(
    variant.effective_policy,
    variant.inventory_tracking_policy,
    parent.effective_policy,
    parent.inventory_tracking_policy
  );
  const usesSerializedUnits =
    policy === 'serialized_strict' || policy === 'serialized_then_unlimited';
  const variantScalar = toOptionalNonNegativeInteger(variant.stock_quantity);
  const serializedUnits = usesSerializedUnits
    ? toOptionalNonNegativeInteger(variant.available_units)
    : null;
  const onHand =
    policy === 'serialized_strict'
      ? (serializedUnits ?? variantScalar ?? 0)
      : (serializedUnits ?? variantScalar ?? fallbackParentStock);

  if (isInactiveProductStatus(parent.status)) {
    return buildInactiveAvailability(onHand);
  }

  if (typeof variant.is_purchasable === 'boolean') {
    if (!variant.is_purchasable) {
      return buildTrackedStrictAvailability(0, false);
    }
    if (
      policy === 'serialized_strict' &&
      serializedUnits !== null &&
      serializedUnits <= 0
    ) {
      return buildTrackedStrictAvailability(0, false);
    }
    if (policy === 'serialized_then_unlimited' || policy === 'continue') {
      return buildTrackedUnlimitedAvailability(onHand, true);
    }
    if (
      !isManagedFlag(parent.manage_stock, options) &&
      policy !== 'serialized_strict' &&
      policy !== 'deny' &&
      policy !== 'standard'
    ) {
      return buildUnmanagedAvailability(onHand);
    }
    if (onHand > 0) {
      return buildTrackedStrictAvailability(onHand, true);
    }
    const hasAuthoritativeZeroTrackedScalar =
      !usesSerializedUnits && policy !== null && variantScalar === 0;
    if (hasAuthoritativeZeroTrackedScalar) {
      return buildTrackedStrictAvailability(0, false);
    }
    // Lightweight projections (e.g. LCP / catalog cards) can emit
    // `is_purchasable: true` with legacy `stock_quantity: 0` when positive
    // serialized units exist in SQL without projecting `available_units`.
    // Keep purchasability true without fabricating a public display count or
    // opening an infinite cart enforcement cap.
    return buildProjectedPurchasableTrackedAvailability();
  }

  if (policy === 'serialized_then_unlimited' || policy === 'continue') {
    return buildTrackedUnlimitedAvailability(onHand, true);
  }

  if (policy === 'serialized_strict') {
    const strictUnits = serializedUnits ?? variantScalar ?? 0;
    return buildTrackedStrictAvailability(strictUnits);
  }

  if (policy === 'deny' || policy === 'standard') {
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

  return buildTrackedStrictAvailability(parentStock);
}
