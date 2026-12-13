import { resolveCatalogVariantAvailability } from '@baci/shared/lib';

export function getMcpOfferAvailability(
  manageStock: boolean | null | undefined,
  quantity: number | null | undefined,
  inventoryTrackingPolicy?: string | null
): {
  availability: 'unconfirmed' | 'in_stock' | 'out_of_stock';
  label: string;
} {
  const resolved = resolveCatalogVariantAvailability(
    {
      manage_stock: manageStock,
      inventory_tracking_policy: inventoryTrackingPolicy,
    },
    { stock_quantity: quantity },
    { missingVariantStockPolicy: 'zero' }
  );

  return resolved.isPurchasable
    ? { availability: 'in_stock', label: 'In Stock' }
    : { availability: 'out_of_stock', label: 'Out of Stock' };
}
