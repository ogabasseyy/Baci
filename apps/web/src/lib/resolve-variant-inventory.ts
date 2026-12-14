import {
  type ProductInventoryLike,
  resolveCatalogVariantAvailability,
  type VariantInventoryLike,
} from '@baci/shared/lib/product-inventory';
import { getEffectiveStock } from './product-stock';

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
  const isUnmanaged = resolved.mode === 'unmanaged';
  return {
    manageStock: !isUnmanaged,
    stock: isUnmanaged ? getEffectiveStock(parent) : resolved.stock,
    stockQuantity: resolved.stockQuantity,
    purchasable: resolved.isPurchasable,
  };
}
