import { describe, expect, it } from 'vitest';
import { applySearchSerializedAnchorSummaries } from './apply-search-serialized-anchor-summary';
import { getMcpProductStockSummary } from './product-stock-summary';

describe('applySearchSerializedAnchorSummaries', () => {
  it('propagates anchor serialized_strict override over stored serialized_then_unlimited parent policy', () => {
    const [projected] = applySearchSerializedAnchorSummaries(
      [
        {
          id: 'prod-1',
          has_variants: false,
          manage_stock: true,
          stock_quantity: 0,
          inventory_tracking_policy: 'serialized_then_unlimited',
        },
      ],
      new Map([
        [
          'prod-1',
          {
            productId: 'prod-1',
            variantId: null,
            publicAvailableUnits: 0,
            inventoryTrackingPolicy: 'serialized_strict',
          },
        ],
      ]),
      new Set()
    );

    expect(projected).toMatchObject({
      effective_policy: 'serialized_strict',
      available_units: 0,
      stock_quantity: 0,
      manage_stock: true,
    });
    expect(getMcpProductStockSummary(projected)).toEqual({
      confidence: 'none',
      inStock: false,
      level: 'Out of Stock',
    });
  });

  it('clears stored serialized parent policy to off when anchor RPC succeeds with no serialized row', () => {
    const [projected] = applySearchSerializedAnchorSummaries(
      [
        {
          id: 'prod-2',
          has_variants: false,
          manage_stock: true,
          stock_quantity: 0,
          inventory_tracking_policy: 'serialized_then_unlimited',
        },
      ],
      new Map(),
      new Set()
    );

    expect(projected.effective_policy).toBe('off');
    expect(getMcpProductStockSummary(projected)).toEqual({
      confidence: 'none',
      inStock: false,
      level: 'Out of Stock',
    });
  });
});
