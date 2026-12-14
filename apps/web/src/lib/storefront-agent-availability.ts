import {
  type ProductInventoryLike,
  resolveCatalogProductAvailability,
  resolveCatalogVariantAvailability,
  type VariantInventoryLike,
} from '@baci/shared/lib/product-inventory';
import { getEffectiveStock, type ManagedStockLike } from '@/lib/product-stock';

export type StorefrontAgentAvailability = {
  availability: 'in_stock' | 'out_of_stock';
  inventory_policy: 'tracked' | 'untracked';
  is_purchasable: boolean;
  quantity_available: number | null;
  stock: number;
};

export function coerceStorefrontManageStock(
  value: ManagedStockLike['manage_stock']
): boolean {
  // Storefront read contract: null or missing stock tracking means unmanaged
  // inventory, which is treated as available without a finite quantity.
  return !(value === false || value == null);
}

export function isUnmanagedStock(
  product: Pick<
    ProductInventoryLike,
    'manage_stock' | 'inventory_tracking_policy' | 'effective_policy'
  >
): boolean {
  if (
    typeof product.manage_stock !== 'boolean' &&
    product.manage_stock != null
  ) {
    return false;
  }
  const policy = (
    product.effective_policy ??
    product.inventory_tracking_policy ??
    ''
  )
    .trim()
    .toLowerCase();
  if (policy === 'serialized_then_unlimited' || policy === 'continue') {
    return true;
  }
  if (
    policy === 'serialized_strict' ||
    policy === 'deny' ||
    policy === 'standard'
  ) {
    return false;
  }
  return coerceStorefrontManageStock(product.manage_stock) === false;
}

export function getStorefrontAgentAvailability(
  product: ManagedStockLike &
    Pick<
      ProductInventoryLike,
      | 'status'
      | 'inventory_tracking_policy'
      | 'effective_policy'
      | 'available_units'
    >
): StorefrontAgentAvailability {
  const stock = getEffectiveStock(product);
  const normalizedManageStock =
    typeof product.manage_stock === 'boolean' || product.manage_stock == null
      ? product.manage_stock
      : true;
  const resolved = resolveCatalogProductAvailability({
    ...product,
    manage_stock: normalizedManageStock,
    stock,
    stock_quantity: stock,
  });
  const policy = (
    product.effective_policy ??
    product.inventory_tracking_policy ??
    ''
  )
    .trim()
    .toLowerCase();
  const usesSerializedUnits =
    (policy === 'serialized_strict' || policy === 'deny') &&
    typeof product.available_units === 'number';

  return {
    availability: resolved.availability,
    inventory_policy: resolved.inventoryPolicy,
    is_purchasable: resolved.isPurchasable,
    quantity_available: resolved.publicQuantity,
    stock:
      resolved.mode === 'inactive'
        ? 0
        : usesSerializedUnits
          ? (resolved.publicQuantity ?? 0)
          : stock,
  };
}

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
