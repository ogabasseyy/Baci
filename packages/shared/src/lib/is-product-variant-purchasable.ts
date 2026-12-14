import {
  resolveCatalogVariantAvailability,
  type VariantInventoryLike,
} from './product-inventory';

export type ProductVariantPurchasabilityLike = VariantInventoryLike;

export function isProductVariantPurchasable(
  manageStock: boolean | null | undefined,
  variant: ProductVariantPurchasabilityLike
): boolean {
  const rawPolicy =
    variant.effective_policy ?? variant.inventory_tracking_policy;
  const normalizedPolicy =
    typeof rawPolicy === 'string' ? rawPolicy.trim().toLowerCase() : '';
  const hasExplicitPolicySignal =
    normalizedPolicy !== '' && normalizedPolicy !== 'off';
  const hasVariantStockSignal =
    typeof variant.is_purchasable === 'boolean' ||
    typeof variant.in_stock === 'boolean' ||
    typeof variant.stock_quantity === 'number' ||
    hasExplicitPolicySignal;

  if (!hasVariantStockSignal) {
    return true;
  }

  return resolveCatalogVariantAvailability(
    { manage_stock: manageStock !== false },
    variant
  ).isPurchasable;
}
