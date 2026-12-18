import {
  type ProductInventoryLike,
  resolveCatalogVariantAvailability,
  type VariantInventoryLike,
} from '@baci/shared/lib/product-inventory';
import type { ManagedStockLike } from '@/lib/product-stock';
import type { StorefrontAgentAvailability } from '@/lib/storefront-agent-availability';

export function getStorefrontVariantAgentAvailability(
  parent: ManagedStockLike &
    Pick<
      ProductInventoryLike,
      | 'status'
      | 'inventory_tracking_policy'
      | 'effective_policy'
      | 'available_units'
    >,
  variant: VariantInventoryLike
): StorefrontAgentAvailability {
  const normalizedManageStock =
    typeof parent.manage_stock === 'boolean' || parent.manage_stock == null
      ? parent.manage_stock
      : true;
  const resolved = resolveCatalogVariantAvailability(
    {
      ...parent,
      manage_stock: normalizedManageStock,
    },
    variant,
    { missingVariantStockPolicy: 'zero' }
  );

  return {
    availability: resolved.availability,
    inventory_policy: resolved.inventoryPolicy,
    is_purchasable: resolved.isPurchasable,
    quantity_available: resolved.publicQuantity,
    stock:
      resolved.inventoryPolicy === 'tracked'
        ? (resolved.publicQuantity ?? 0)
        : resolved.onHandQuantity,
  };
}
