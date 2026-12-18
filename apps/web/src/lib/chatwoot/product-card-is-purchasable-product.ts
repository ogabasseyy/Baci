import { isProductStockManaged } from './product-card-is-stock-managed';
import { parentEffectiveStock } from './product-card-parent-effective-stock';

export function isPurchasableProduct(
  product: Record<string, unknown>
): boolean {
  const stock = parentEffectiveStock(product);
  return (
    !isProductStockManaged(product) || (Number.isFinite(stock) && stock > 0)
  );
}
