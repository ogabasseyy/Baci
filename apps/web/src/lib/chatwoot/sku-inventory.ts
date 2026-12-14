import { isProductVariantPurchasable } from '@baci/shared/lib/is-product-variant-purchasable';
import { isProductStockManaged } from './product-card-is-stock-managed';
import { numericStock } from './product-card-numeric-stock';

// A SKU inherits inventory policy, never a sibling's or parent's quantity.
export function skuInventory(
  product: Record<string, unknown>,
  row: Record<string, unknown>
) {
  const policy =
    row.effective_policy ??
    row.inventory_tracking_policy ??
    product.effective_policy ??
    product.inventory_tracking_policy;
  const managed = isProductStockManaged({
    ...product,
    effective_policy: policy,
  });
  const scalar = numericStock(row.stock_quantity);
  const units = numericStock(row.available_units);
  const quantity = policy === 'serialized_strict' ? (units ?? scalar) : scalar;
  const unverified =
    managed &&
    quantity === null &&
    typeof row.is_purchasable !== 'boolean' &&
    (policy === 'serialized_strict' || typeof row.in_stock !== 'boolean');
  const available =
    !unverified &&
    isProductVariantPurchasable(managed, {
      effective_policy: typeof policy === 'string' ? policy : undefined,
      available_units: units,
      stock_quantity: scalar,
      in_stock: typeof row.in_stock === 'boolean' ? row.in_stock : undefined,
      is_purchasable:
        typeof row.is_purchasable === 'boolean'
          ? row.is_purchasable
          : undefined,
    });
  return {
    managed,
    unverified,
    available,
    // A purchasability flag authorizes a sale, not a count.
    stock:
      !managed || unverified
        ? null
        : !available
          ? 0
          : quantity !== null && Number.isSafeInteger(quantity) && quantity > 0
            ? quantity
            : null,
  };
}
