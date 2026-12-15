import { describe, expect, it } from 'vitest';
import { getProductPriceRange } from './get-product-price-range';

describe('getProductPriceRange', () => {
  it('suppresses advertised prices for archived products and null/zero-stock managed strict products', () => {
    expect(
      getProductPriceRange({
        name: 'iPhone 13',
        status: 'archived',
        manage_stock: false,
        price: 390_500,
      })
    ).toBeNull();

    expect(
      getProductPriceRange({
        name: 'Managed Null Stock Phone',
        status: 'active',
        manage_stock: true,
        stock_quantity: null,
        price: 450_000,
      })
    ).toBeNull();

    expect(
      getProductPriceRange({
        name: 'Managed Zero Stock Phone',
        status: 'active',
        manage_stock: true,
        stock_quantity: 0,
        price: 450_000,
      })
    ).toBeNull();

    expect(
      getProductPriceRange({
        name: 'Depleted Unloaded Variant Phone',
        status: 'active',
        has_variants: true,
        manage_stock: true,
        stock_quantity: 0,
        variants: [],
        min_variant_price: 390_000,
        max_variant_price: 520_000,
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
          { price_override: 950_000, stock_quantity: 0 },
          { price_override: 1_100_000, stock_quantity: 0 },
        ],
      })
    ).toEqual({
      min: 950_000,
      max: 1_100_000,
      hasRange: true,
    });
  });

  it('routes variant effective_policy/available_units and finite condition-offer allocations through the shared SSoT', () => {
    expect(
      getProductPriceRange({
        name: 'iPhone 14 Pro',
        status: 'active',
        manage_stock: false,
        stock_quantity: 5,
        has_variants: true,
        variants: [
          {
            price_override: 500_000,
            effective_policy: 'serialized_strict',
            available_units: 0,
            stock_quantity: 5,
          },
          {
            price_override: 620_000,
            effective_policy: 'serialized_strict',
            available_units: 2,
            stock_quantity: 0,
          },
        ],
        offers: [
          { price: 420_000, status: 'active', stock_quantity: 0 },
          { price: 580_000, status: 'active', stock_quantity: 1 },
        ],
      })
    ).toEqual({
      min: 580_000,
      max: 620_000,
      hasRange: true,
    });
  });

  it('preserves positive legacy stock fallback when evaluating inherited condition offers with null stock_quantity', () => {
    expect(
      getProductPriceRange({
        name: 'Legacy Stocked Phone',
        status: 'active',
        manage_stock: true,
        stock_quantity: 0,
        stock: 5,
        price: 230_000,
        offers: [{ price: 180_000, status: 'active', stock_quantity: null }],
      })
    ).toEqual({
      min: 180_000,
      max: 230_000,
      hasRange: true,
    });
  });
});
