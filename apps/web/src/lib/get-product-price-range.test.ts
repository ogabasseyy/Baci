import { describe, expect, it } from 'vitest';
import { getProductPriceRange } from './get-product-price-range';

describe('getProductPriceRange', () => {
  it('suppresses advertised prices for archived or inactive products regardless of manage_stock', () => {
    expect(
      getProductPriceRange({
        name: 'iPhone 13',
        status: 'archived',
        manage_stock: false,
        price: 390_500,
      })
    ).toBeNull();
  });

  it('keeps tracked partner-backed continue and serialized_then_unlimited products advertisable at zero shelf stock', () => {
    expect(
      getProductPriceRange({
        name: 'Galaxy S25',
        status: 'active',
        manage_stock: true,
        inventory_tracking_policy: 'continue',
        stock_quantity: 0,
        price: 1_200_000,
      })
    ).toEqual({
      min: 1_200_000,
      max: 1_200_000,
      hasRange: false,
    });

    expect(
      getProductPriceRange({
        name: 'Pixel 9 Pro',
        status: 'active',
        manage_stock: true,
        effective_policy: 'serialized_then_unlimited',
        stock_quantity: 0,
        has_variants: true,
        variants: [
          {
            price_override: 950_000,
            stock_quantity: 0,
          },
          {
            price_override: 1_100_000,
            stock_quantity: 0,
          },
        ],
      })
    ).toEqual({
      min: 950_000,
      max: 1_100_000,
      hasRange: true,
    });
  });

  it('excludes depleted variants on managed strict products', () => {
    expect(
      getProductPriceRange({
        name: 'iPhone 14',
        status: 'active',
        manage_stock: true,
        stock_quantity: 0,
        has_variants: true,
        variants: [
          { price_override: 500_000, stock_quantity: 0 },
          { price_override: 620_000, stock_quantity: 2 },
        ],
      })
    ).toEqual({
      min: 620_000,
      max: 620_000,
      hasRange: false,
    });
  });
});
