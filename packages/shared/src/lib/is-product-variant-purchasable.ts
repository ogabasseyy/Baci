import {
  resolveCatalogVariantAvailability,
  type VariantInventoryLike,
} from './product-inventory';

export type ProductVariantPurchasabilityLike = VariantInventoryLike;

export function isProductVariantPurchasable(
  manageStock: boolean | null | undefined,
  variant: ProductVariantPurchasabilityLike
): boolean {
  return resolveCatalogVariantAvailability(
    { manage_stock: manageStock !== false },
    variant
  ).isPurchasable;
}
