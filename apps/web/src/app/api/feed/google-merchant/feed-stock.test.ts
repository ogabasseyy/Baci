import { describe, expect, it } from 'vitest';
import { FEED_CONSTANTS } from './feed-constants';
import { getFeedStockCount } from './feed-stock';

describe('getFeedStockCount', () => {
  it('keeps zero-scalar variants in stock under serialized_then_unlimited and continue parent policies even when variant entry was missing', () => {
    expect(
      getFeedStockCount(
        {
          id: 'p-stu',
          name: 'Partner Phone',
          description: 'Phone',
          price: 500_000,
          stock: 0,
          stock_quantity: 0,
          manage_stock: true,
          inventory_tracking_policy: 'serialized_then_unlimited',
        },
        { stock_quantity: 0, effective_policy: 'serialized_then_unlimited' }
      )
    ).toBe(FEED_CONSTANTS.UNLIMITED_STOCK_QUANTITY);
  });

  it('aggregates selectable variant availability for parent-only legacy variant listings under serialized_strict parents', () => {
    expect(
      getFeedStockCount({
        id: 'p-legacy-variants',
        name: 'Legacy Variant Phone',
        description: 'Phone',
        price: 750_000,
        stock: 0,
        stock_quantity: 0,
        manage_stock: false,
        has_variants: true,
        variant_model: 'legacy',
        inventory_tracking_policy: 'serialized_strict',
        effective_policy: 'serialized_strict',
        available_units: 0,
        variants: [
          {
            id: 'var-strict-empty',
            stock_quantity: 0,
            effective_policy: 'serialized_strict',
            available_units: 0,
          },
          {
            id: 'var-partner-unlimited',
            stock_quantity: 0,
            effective_policy: 'serialized_then_unlimited',
            available_units: 0,
          },
        ],
      })
    ).toBe(FEED_CONSTANTS.UNLIMITED_STOCK_QUANTITY);
  });
});
