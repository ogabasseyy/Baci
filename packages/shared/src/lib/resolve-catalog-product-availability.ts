import { catalogAvailabilityInternals } from './catalog-availability-internals';
import type {
  CatalogAvailabilityOptions,
  ProductInventoryLike,
  ResolvedCatalogAvailability,
} from './product-inventory-types';

const {
  buildInactiveAvailability,
  buildTrackedStrictAvailability,
  buildTrackedUnlimitedAvailability,
  buildUnmanagedAvailability,
  computeLegacyCompatibleScalarStock,
  isInactiveProductStatus,
  isManagedFlag,
  resolveEffectiveTrackingPolicy,
  toOptionalNonNegativeInteger,
} = catalogAvailabilityInternals;

export function resolveCatalogProductAvailability(
  product: ProductInventoryLike,
  options?: CatalogAvailabilityOptions
): ResolvedCatalogAvailability {
  const effectiveStock = computeLegacyCompatibleScalarStock(product);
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
