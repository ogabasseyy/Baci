import {
  type ProductInventoryLike,
  resolveCatalogVariantAvailability,
  type VariantInventoryLike,
} from '@baci/shared/lib';

export function getMcpVariantAvailability(
  parent: ProductInventoryLike,
  variant: VariantInventoryLike
): {
  availability: 'unconfirmed' | 'in_stock' | 'out_of_stock';
  isPurchasable: boolean;
  label: string;
  publicQuantity: number | null;
} {
  const resolved = resolveCatalogVariantAvailability(parent, variant, {
    missingVariantStockPolicy: 'zero',
  });

  return {
    availability: resolved.isPurchasable ? 'in_stock' : 'out_of_stock',
    isPurchasable: resolved.isPurchasable,
    label: resolved.isPurchasable ? 'In Stock' : 'Out of Stock',
    publicQuantity: resolved.publicQuantity,
  };
}

/**
 * Resolves MCP condition-offer availability directly from the authoritative
 * `resolveMcpOfferStock` allocation (`get_storefront_offer_resolution`).
 * Finite allocations bind even on unmanaged or `serialized_then_unlimited`
 * parents (`0` is sold out; `Number.MAX_SAFE_INTEGER` is unbounded; negative
 * allocations stay unclamped so output schema validation fails closed).
 */
export function getMcpOfferAvailability(
  quantity: number | null | undefined
): {
  availability: 'unconfirmed' | 'in_stock' | 'out_of_stock';
  isPurchasable: boolean;
  label: string;
  publicQuantity: number | null;
} {
  if (quantity === Number.MAX_SAFE_INTEGER) {
    return {
      availability: 'in_stock',
      isPurchasable: true,
      label: 'In Stock',
      publicQuantity: null,
    };
  }

  if (typeof quantity !== 'number' || !Number.isFinite(quantity)) {
    return {
      availability: 'out_of_stock',
      isPurchasable: false,
      label: 'Out of Stock',
      publicQuantity: 0,
    };
  }

  if (quantity < 0) {
    return {
      availability: 'out_of_stock',
      isPurchasable: false,
      label: 'Out of Stock',
      publicQuantity: Math.trunc(quantity),
    };
  }

  const units = Math.trunc(quantity);
  const isPurchasable = units > 0;
  return {
    availability: isPurchasable ? 'in_stock' : 'out_of_stock',
    isPurchasable,
    label: isPurchasable ? 'In Stock' : 'Out of Stock',
    publicQuantity: units,
  };
}
