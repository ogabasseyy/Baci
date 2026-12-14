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
