import { describe, expect, it } from 'vitest';
import { getStructuredDiscoveryStockSummary } from './structured-discovery-stock-summary';

describe('getStructuredDiscoveryStockSummary', () => {
  it('inherits parent stock for a paired variant with null quantity', () => {
    const summary = getStructuredDiscoveryStockSummary({
      product: { manage_stock: true, stock_quantity: 5 },
      parentStock: { manage_stock: true, stock_quantity: 5 },
      kind: 'offer',
      pairedVariant: { stock_quantity: null },
      selectedStockQuantity: null,
    });
    expect(summary).toMatchObject({ inStock: true, level: 'Last Units' });
  });

  it('enforces serialized strict stock even when the parent is unmanaged', () => {
    const summary = getStructuredDiscoveryStockSummary({
      product: { manage_stock: false },
      parentStock: { manage_stock: false, stock_quantity: 0 },
      kind: 'variant',
      selectedPolicy: 'serialized_strict',
      selectedStockQuantity: 0,
    });
    expect(summary).toMatchObject({ inStock: false, level: 'Out of Stock' });
  });

  it('preserves a selected variant off policy override when the unmanaged parent stores serialized_strict', () => {
    const summary = getStructuredDiscoveryStockSummary({
      product: {
        manage_stock: false,
        inventory_tracking_policy: 'serialized_strict',
        stock_quantity: 0,
      },
      parentStock: { manage_stock: false, stock_quantity: 0 },
      kind: 'variant',
      selectedPolicy: 'off',
      selectedStockQuantity: 0,
    });
    expect(summary).toMatchObject({
      confidence: 'high',
      inStock: true,
      level: 'In Stock',
    });
  });

  it('excludes base serialized units and unlimited parent policy when summarizing a bare selected condition offer', () => {
    const strictParentOfferSummary = getStructuredDiscoveryStockSummary({
      product: {
        manage_stock: true,
        effective_policy: 'serialized_strict',
        inventory_tracking_policy: 'serialized_strict',
        available_units: 20,
        stock_quantity: 20,
      },
      parentStock: { manage_stock: true, stock_quantity: 20 },
      kind: 'offer',
      selectedStockQuantity: 2,
    });
    expect(strictParentOfferSummary).toEqual({
      confidence: 'low',
      inStock: true,
      level: 'Last Units',
    });

    const unlimitedParentFiniteOfferSummary =
      getStructuredDiscoveryStockSummary({
        product: {
          manage_stock: false,
          effective_policy: 'serialized_then_unlimited',
          inventory_tracking_policy: 'serialized_then_unlimited',
          available_units: 0,
          stock_quantity: 9999,
        },
        parentStock: { manage_stock: false, stock_quantity: 9999 },
        kind: 'offer',
        selectedStockQuantity: 2,
      });
    expect(unlimitedParentFiniteOfferSummary).toEqual({
      confidence: 'low',
      inStock: true,
      level: 'Last Units',
    });

    const unmanagedParentInheritedOfferSummary =
      getStructuredDiscoveryStockSummary({
        product: {
          manage_stock: false,
          stock_quantity: 0,
        },
        parentStock: { manage_stock: false, stock_quantity: 0 },
        kind: 'offer',
        selectedStockQuantity: null,
      });
    expect(unmanagedParentInheritedOfferSummary).toEqual({
      confidence: 'high',
      inStock: true,
      level: 'In Stock',
    });
  });
});
