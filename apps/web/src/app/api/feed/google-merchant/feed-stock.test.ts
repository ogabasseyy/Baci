import { describe, expect, it } from 'vitest';
import { FEED_CONSTANTS } from './feed-constants';
import {
  getFeedConditionOfferStockCount,
  getFeedStockCount,
} from './feed-stock';

describe('getFeedConditionOfferStockCount', () => {
  it('inherits parent serialized_strict available_units and managed parent stock for null-scalar offers', () => {
    expect(
      getFeedConditionOfferStockCount(
        {
          id: 'p-strict',
          name: 'Strict Phone',
          description: 'Phone',
          price: 500_000,
          stock: 5,
          manage_stock: true,
          effective_policy: 'serialized_strict',
          available_units: 3,
          stock_quantity: 5,
        },
        { stock_quantity: null }
      )
    ).toBe(3);

    expect(
      getFeedConditionOfferStockCount(
        {
          id: 'p-managed',
          name: 'Managed Phone',
          description: 'Phone',
          price: 500_000,
          stock: 4,
          manage_stock: true,
          stock_quantity: 4,
        },
        { stock_quantity: null }
      )
    ).toBe(4);
  });

  it('binds explicit zero condition-offer stock even on unlimited or unmanaged parents', () => {
    expect(
      getFeedConditionOfferStockCount(
        {
          id: 'p-unmanaged',
          name: 'Unmanaged Phone',
          description: 'Phone',
          price: 500_000,
          stock: 0,
          manage_stock: false,
          stock_quantity: 0,
        },
        { stock_quantity: 0 }
      )
    ).toBe(0);

    expect(
      getFeedConditionOfferStockCount(
        {
          id: 'p-unmanaged',
          name: 'Unmanaged Phone',
          description: 'Phone',
          price: 500_000,
          stock: 0,
          manage_stock: false,
          stock_quantity: 0,
        },
        { stock_quantity: null }
      )
    ).toBe(FEED_CONSTANTS.UNLIMITED_STOCK_QUANTITY);
  });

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
});
