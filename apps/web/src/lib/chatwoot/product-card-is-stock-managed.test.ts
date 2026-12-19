import { expect, it } from 'vitest';
import { isProductStockManaged } from './product-card-is-stock-managed';

it.each([
  [
    { effective_policy: 'serialized_then_unlimited', manage_stock: true },
    false,
  ],
  [{ effective_policy: 'serialized_strict', manage_stock: false }, true],
  [{ inventory_tracking_policy: 'serialized_then_unlimited' }, false],
  [{ manage_stock: false }, false],
  [{ manage_stock: null }, false],
  [{ manage_stock: null, effective_policy: 'serialized_strict' }, true],
  [{ manage_stock: true }, true],
  [{}, true],
] as const)('derives management from product inventory data %j', (product, expected) => {
  expect(isProductStockManaged(product)).toBe(expected);
});
