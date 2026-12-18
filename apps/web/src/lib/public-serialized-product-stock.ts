import { UNBOUNDED_CATALOG_STOCK_QUANTITY } from '@baci/shared/lib/product-inventory';
import type { PublicSerializedVariantSummary } from './public-serialized-variant-summary';

export const SERIALIZED_THEN_UNLIMITED_STOCK_QUANTITY =
  UNBOUNDED_CATALOG_STOCK_QUANTITY;

/** Public product-level stock derived from the simple product's anchor. */
export function getPublicSerializedProductStock(
  summary: Pick<
    PublicSerializedVariantSummary,
    'inventoryTrackingPolicy' | 'publicAvailableUnits'
  >
) {
  const { inventoryTrackingPolicy, publicAvailableUnits } = summary;
  const simpleStockTracking =
    inventoryTrackingPolicy === 'off'
      ? {}
      : {
          track_quantity: inventoryTrackingPolicy === 'serialized_strict',
          manage_stock: inventoryTrackingPolicy === 'serialized_strict',
        };
  const units =
    inventoryTrackingPolicy === 'serialized_then_unlimited' &&
    publicAvailableUnits === 0
      ? SERIALIZED_THEN_UNLIMITED_STOCK_QUANTITY
      : publicAvailableUnits;
  return {
    inventory_tracking_policy: inventoryTrackingPolicy,
    quantity: units,
    stock_quantity: units,
    stock: units,
    ...simpleStockTracking,
  };
}
