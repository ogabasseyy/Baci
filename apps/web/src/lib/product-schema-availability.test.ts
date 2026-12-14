import { describe, expect, it } from 'vitest';
import {
  getConditionOfferSchemaAvailability,
  getProductSchemaAvailability,
  getVariantSchemaAvailability,
} from './product-schema-availability';

describe('product-schema-availability', () => {
  it('resolves base product schema availability via the catalog SSoT', () => {
    expect(
      getProductSchemaAvailability({ manage_stock: false, stock_quantity: 0 })
    ).toBe('https://schema.org/InStock');
    expect(
      getProductSchemaAvailability({ manage_stock: true, stock_quantity: 0 })
    ).toBe('https://schema.org/OutOfStock');
  });

  it('resolves variant schema availability with zero fallback when scalar stock is omitted', () => {
    expect(
      getVariantSchemaAvailability(
        { manage_stock: true, stock_quantity: 5 },
        {}
      )
    ).toBe('https://schema.org/OutOfStock');
    expect(
      getVariantSchemaAvailability(
        { manage_stock: true, stock_quantity: 0 },
        { effective_policy: 'serialized_then_unlimited', stock_quantity: 0 }
      )
    ).toBe('https://schema.org/InStock');
  });

  it('binds zero condition-offer allocations even on unlimited or unmanaged parents while honoring unbounded null allocations', () => {
    for (const parent of [
      {
        manage_stock: true,
        effective_policy: 'serialized_then_unlimited',
        stock_quantity: 0,
      },
      {
        manage_stock: true,
        inventory_tracking_policy: 'continue',
        stock_quantity: 0,
      },
      {
        manage_stock: false,
        stock_quantity: 0,
      },
    ]) {
      expect(
        getConditionOfferSchemaAvailability(parent, { stock_quantity: 0 })
      ).toBe('https://schema.org/OutOfStock');
      expect(
        getConditionOfferSchemaAvailability(parent, { stock_quantity: 2 })
      ).toBe('https://schema.org/InStock');
      expect(
        getConditionOfferSchemaAvailability(parent, { stock_quantity: null })
      ).toBe('https://schema.org/InStock');
    }

    expect(
      getConditionOfferSchemaAvailability(
        {
          manage_stock: true,
          effective_policy: 'serialized_strict',
          available_units: 0,
          stock_quantity: 4,
        },
        { stock_quantity: 3 }
      )
    ).toBe('https://schema.org/OutOfStock');
  });
});
