import { describe, expect, it } from 'vitest';
import { getMcpProductStockSummary } from './product-stock-summary';

describe('getMcpProductStockSummary', () => {
  it('marks untracked and partner-backed items as in stock', () => {
    expect(
      getMcpProductStockSummary({
        manage_stock: false,
        stock_quantity: 0,
      })
    ).toEqual({
      confidence: 'high',
      inStock: true,
      level: 'In Stock',
    });

    expect(
      getMcpProductStockSummary({
        manage_stock: true,
        inventory_tracking_policy: 'continue',
        stock_quantity: 0,
      })
    ).toEqual({
      confidence: 'high',
      inStock: true,
      level: 'In Stock',
    });
  });

  it('uses quantity bands for managed stock', () => {
    expect(
      getMcpProductStockSummary({
        manage_stock: true,
        stock_quantity: 11,
      })
    ).toEqual({
      confidence: 'high',
      inStock: true,
      level: 'High Stock',
    });

    expect(
      getMcpProductStockSummary({
        manage_stock: true,
        stock_quantity: 10,
      })
    ).toEqual({
      confidence: 'low',
      inStock: true,
      level: 'Low Stock',
    });

    expect(
      getMcpProductStockSummary({
        manage_stock: true,
        stock_quantity: 6,
      })
    ).toEqual({
      confidence: 'low',
      inStock: true,
      level: 'Low Stock',
    });

    expect(
      getMcpProductStockSummary({
        manage_stock: true,
        stock_quantity: 5,
      })
    ).toEqual({
      confidence: 'low',
      inStock: true,
      level: 'Last Units',
    });

    expect(
      getMcpProductStockSummary({
        manage_stock: true,
        stock_quantity: 1,
      })
    ).toEqual({
      confidence: 'low',
      inStock: true,
      level: 'Last Units',
    });
  });

  it('marks managed zero stock as out of stock', () => {
    expect(
      getMcpProductStockSummary({
        manage_stock: true,
        stock_quantity: 0,
      })
    ).toEqual({
      confidence: 'none',
      inStock: false,
      level: 'Out of Stock',
    });
  });

  it('uses variant quantities for tracked variant products', () => {
    expect(getMcpProductStockSummary(
      { has_variants: true, manage_stock: true, stock_quantity: 0 },
      [{ stock_quantity: 0 }, { stock_quantity: 2 }]
    )).toEqual({ confidence: 'low', inStock: true, level: 'Last Units' });

    expect(getMcpProductStockSummary(
      { has_variants: true, manage_stock: true, stock_quantity: 0 }
    )).toEqual({ confidence: 'unconfirmed', inStock: null, level: 'Temporarily unverified' });
  });

  it('counts available condition offers and distinguishes empty results from failed lookups', () => {
    const product = {
      has_condition_offers: true,
      has_variants: true,
      manage_stock: true,
      stock_quantity: 0,
    };
    expect(getMcpProductStockSummary(product, [], [{ stock_quantity: 2 }])).toEqual({
      confidence: 'low', inStock: true, level: 'Last Units',
    });
    expect(getMcpProductStockSummary(product, [], [])).toEqual({
      confidence: 'none', inStock: false, level: 'Out of Stock',
    });
    expect(getMcpProductStockSummary(product)).toEqual({
      confidence: 'unconfirmed', inStock: null, level: 'Temporarily unverified',
    });
    expect(getMcpProductStockSummary(
      { has_condition_offers: true, manage_stock: true, stock_quantity: 10 },
      undefined,
      [{ stock_quantity: 2 }]
    )).toEqual({ confidence: 'low', inStock: true, level: 'Low Stock' });
  });

  it('keeps nullish stock inputs on the documented default paths', () => {
    expect(
      getMcpProductStockSummary({
        manage_stock: null,
        stock_quantity: null,
      })
    ).toEqual({
      confidence: 'high',
      inStock: true,
      level: 'In Stock',
    });

    expect(
      getMcpProductStockSummary({
        manage_stock: true,
        stock_quantity: null,
      })
    ).toEqual({
      confidence: 'none',
      inStock: false,
      level: 'Out of Stock',
    });
  });

  it('fails closed to unconfirmed when variant or offer lookups fail on unmanaged or partner-backed products', () => {
    expect(
      getMcpProductStockSummary({
        has_variants: true,
        manage_stock: false,
        stock_quantity: 0,
      })
    ).toEqual({
      confidence: 'unconfirmed',
      inStock: null,
      level: 'Temporarily unverified',
    });

    expect(
      getMcpProductStockSummary({
        has_condition_offers: true,
        manage_stock: true,
        inventory_tracking_policy: 'continue',
        stock_quantity: 0,
      })
    ).toEqual({
      confidence: 'unconfirmed',
      inStock: null,
      level: 'Temporarily unverified',
    });
  });

  it('uses serialized available_units rather than raw stock_quantity for tracked variant totals', () => {
    expect(
      getMcpProductStockSummary(
        {
          has_variants: true,
          manage_stock: true,
          stock_quantity: 3,
        },
        [
          {
            stock_quantity: 3,
            effective_policy: 'serialized_strict',
            available_units: 0,
          },
        ]
      )
    ).toEqual({
      confidence: 'none',
      inStock: false,
      level: 'Out of Stock',
    });
  });

  it('marks variant-requiring products out of stock when zero options are purchasable while preserving base sellability on simple products with sold-out optional offers', () => {
    expect(
      getMcpProductStockSummary(
        {
          has_variants: true,
          manage_stock: false,
          stock_quantity: 0,
        },
        []
      )
    ).toEqual({
      confidence: 'none',
      inStock: false,
      level: 'Out of Stock',
    });

    expect(
      getMcpProductStockSummary(
        {
          has_condition_offers: true,
          manage_stock: false,
          stock_quantity: 0,
        },
        undefined,
        [{ stock_quantity: 0 }]
      )
    ).toEqual({
      confidence: 'high',
      inStock: true,
      level: 'In Stock',
    });

    expect(
      getMcpProductStockSummary(
        {
          has_condition_offers: true,
          manage_stock: true,
          inventory_tracking_policy: 'continue',
          stock_quantity: 0,
        },
        undefined,
        []
      )
    ).toEqual({
      confidence: 'high',
      inStock: true,
      level: 'In Stock',
    });

    expect(
      getMcpProductStockSummary(
        {
          has_variants: true,
          manage_stock: true,
          stock_quantity: 0,
        },
        [{ is_purchasable: true, stock_quantity: 0 }]
      )
    ).toEqual({
      confidence: 'low',
      inStock: true,
      level: 'In Stock',
    });
  });
});
