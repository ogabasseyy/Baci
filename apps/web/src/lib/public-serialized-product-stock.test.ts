import { describe, expect, it } from 'vitest';
import { getPublicSerializedProductStock } from './public-serialized-product-stock';

describe('getPublicSerializedProductStock', () => {
  it.each([
    ['serialized_strict', 0, 0, true],
    ['serialized_strict', 3, 3, true],
    ['serialized_then_unlimited', 0, 9999, false],
    ['serialized_then_unlimited', 3, 3, false],
  ] as const)('derives public stock for %s with %i available units', (inventoryTrackingPolicy, publicAvailableUnits, stock, tracksQuantity) => {
    expect(
      getPublicSerializedProductStock({
        inventoryTrackingPolicy,
        publicAvailableUnits,
      })
    ).toEqual({
      inventory_tracking_policy: inventoryTrackingPolicy,
      stock,
      stock_quantity: stock,
      quantity: stock,
      track_quantity: tracksQuantity,
      manage_stock: tracksQuantity,
    });
  });
});
