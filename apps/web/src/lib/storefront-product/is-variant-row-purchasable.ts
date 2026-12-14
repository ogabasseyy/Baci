import { isExplicitlyTrackedVariantStock } from '@/lib/is-explicitly-tracked-variant-stock';
import { isPublicVariantPurchasable } from '@/lib/is-public-variant-purchasable';
import { getEffectiveStock } from '@/lib/product-stock';
import type { Product } from '@/lib/products';

export function isVariantRowPurchasable(
  product: Product,
  child: {
    inventory_tracking_policy?: string | null;
    effective_policy?: string | null;
    available_units?: number | null;
    stock_quantity?: number | null;
  }
): boolean {
  if (isExplicitlyTrackedVariantStock(child)) {
    return isPublicVariantPurchasable(product, child);
  }
  const { stock_quantity: stockQuantity } = child;
  if (product.manage_stock === false || stockQuantity === undefined) {
    return true;
  }
  if (stockQuantity === null) {
    const parentStock = product.stock_quantity ?? product.stock;
    return parentStock == null || getEffectiveStock(product) > 0;
  }
  return stockQuantity > 0;
}
