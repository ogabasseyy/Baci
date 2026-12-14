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

  it('keeps anchorless serialized_then_unlimited simple products In Stock via the RPC LEFT JOIN row while honoring explicit anchor off overrides on active rows only', () => {
    const [anchorlessProjected] = applySearchSerializedAnchorSummaries(
      [
        {
          id: 'prod-anchorless',
          has_variants: false,
          manage_stock: true,
          stock_quantity: 0,
          inventory_tracking_policy: 'serialized_then_unlimited',
        },
      ],
      new Map([
        [
          'prod-anchorless',
          {
            productId: 'prod-anchorless',
            variantId: null,
            publicAvailableUnits: 0,
            inventoryTrackingPolicy: 'serialized_then_unlimited',
          },
        ],
      ]),
      new Set()
    );
    expect(anchorlessProjected.effective_policy).toBe(
      'serialized_then_unlimited'
    );
    expect(getMcpProductStockSummary(anchorlessProjected)).toEqual({
      confidence: 'high',
      inStock: true,
      level: 'In Stock',
    });

    const [anchorOffProjected, nonActiveProjected] =
      applySearchSerializedAnchorSummaries(
        [
          {
            id: 'prod-anchor-off',
            status: 'active',
            has_variants: false,
            manage_stock: true,
            stock_quantity: 0,
            inventory_tracking_policy: 'serialized_then_unlimited',
          } as never,
          {
            id: 'prod-draft',
            status: 'draft',
            has_variants: false,
            manage_stock: true,
            stock_quantity: 0,
            inventory_tracking_policy: 'serialized_then_unlimited',
          } as never,
        ],
        new Map(),
        new Set()
      );

    expect(anchorOffProjected?.effective_policy).toBe('off');
    expect(getMcpProductStockSummary(anchorOffProjected)).toEqual({
      confidence: 'none',
      inStock: false,
      level: 'Out of Stock',
    });
    expect(nonActiveProjected?.effective_policy).toBeUndefined();
  });
});
