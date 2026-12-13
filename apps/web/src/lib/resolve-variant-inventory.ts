import {
  type ProductInventoryLike,
  resolveCatalogVariantAvailability,
  type VariantInventoryLike,
} from '@baci/shared/lib/product-inventory';

/** Shared inventory decision for public availability and cart enforcement. */
export function resolveVariantInventory(
  parent: Pick<
    ProductInventoryLike,
    | 'status'
    | 'manage_stock'
    | 'stock'
    | 'stock_quantity'
    | 'inventory_tracking_policy'
    | 'effective_policy'
  >,
  variant: Pick<
    VariantInventoryLike,
    | 'effective_policy'
    | 'inventory_tracking_policy'
    | 'available_units'
    | 'stock_quantity'
  >
) {
  const resolved = resolveCatalogVariantAvailability(parent, variant, {
    nullManageStockPolicy: 'managed',
  });
  return {
    manageStock: resolved.manageStock,
    stock: resolved.stock,
    stockQuantity: resolved.stockQuantity,
    purchasable: resolved.isPurchasable,
  };
}
