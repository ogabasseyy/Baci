import { expect, it } from 'vitest';
import { FEED_CONSTANTS } from './feed-constants';
import { getFeedStockCount } from './feed-stock';

const product = {
  id: 'p',
  name: 'Phone',
  price: 10,
  description: '',
  stock: 4,
  manage_stock: true,
};
it('uses option stock for managed SKUs and unlimited stock otherwise', () => {
  expect(getFeedStockCount(product, { stock_quantity: 0 })).toBe(0);
  expect(getFeedStockCount(product, { stock_quantity: 7 })).toBe(7);
  expect(getFeedStockCount(product, { stock_quantity: -1 })).toBe(0);
  expect(getFeedStockCount(product, { stock_quantity: Number.NaN })).toBe(0);
  expect(getFeedStockCount(product)).toBe(4);
  expect(
    getFeedStockCount(
      { ...product, manage_stock: false },
      { stock_quantity: 0 }
    )
  ).toBe(FEED_CONSTANTS.UNLIMITED_STOCK_QUANTITY);
});

it('honors continue, serialized_then_unlimited, and serialized_strict policies across product and variant rows', () => {
  expect(
    getFeedStockCount({
      ...product,
      stock: 0,
      stock_quantity: 0,
      manage_stock: true,
      inventory_tracking_policy: 'continue',
    })
  ).toBe(FEED_CONSTANTS.UNLIMITED_STOCK_QUANTITY);

  expect(
    getFeedStockCount(
      { ...product, stock: 0, stock_quantity: 0, manage_stock: true },
      {
        stock_quantity: 0,
        effective_policy: 'serialized_then_unlimited',
        available_units: 0,
      }
    )
  ).toBe(FEED_CONSTANTS.UNLIMITED_STOCK_QUANTITY);

  expect(
    getFeedStockCount(
      { ...product, stock: 0, stock_quantity: 0, manage_stock: false },
      {
        stock_quantity: 0,
        effective_policy: 'serialized_strict',
        available_units: 3,
      }
    )
  ).toBe(3);

  expect(
    getFeedStockCount(
      { ...product, stock: 5, stock_quantity: 5, manage_stock: false },
      {
        stock_quantity: 5,
        effective_policy: 'serialized_strict',
        available_units: 0,
      }
    )
  ).toBe(0);
});
