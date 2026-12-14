import { catalogAvailabilityInternals } from './catalog-availability-internals';
import {
  resolveCatalogVariantAvailability,
  type VariantInventoryLike,
} from './product-inventory';

export type ProductVariantPurchasabilityLike = VariantInventoryLike;

export function isProductVariantPurchasable(
  manageStock: boolean | null | undefined,
  variant: ProductVariantPurchasabilityLike
): boolean {
  const normalizedPolicy =
    catalogAvailabilityInternals.resolveEffectiveTrackingPolicy(
      variant.effective_policy,
      variant.inventory_tracking_policy
    ) ?? '';
  const hasExplicitPolicySignal =
    normalizedPolicy !== '' && normalizedPolicy !== 'off';
  const hasVariantStockSignal =
    typeof variant.is_purchasable === 'boolean' ||
    typeof variant.in_stock === 'boolean' ||
    catalogAvailabilityInternals.toOptionalNonNegativeInteger(
      variant.stock_quantity
    ) !== null ||
    hasExplicitPolicySignal;

  if (!hasVariantStockSignal) {
    return true;
  }

  return resolveCatalogVariantAvailability(
    { manage_stock: manageStock !== false },
    variant
  ).isPurchasable;
}
