import { expect, it } from 'vitest';
import { skuInventory } from './sku-inventory';

const parent = { manage_stock: true, stock_quantity: 32 };
it('keeps unknown SKU counts separate from permission to purchase', () => {
  expect(skuInventory(parent, { stock_quantity: null })).toMatchObject({
    managed: true,
    available: false,
    unverified: true,
    stock: null,
  });
  for (const row of [{ is_purchasable: true }, { in_stock: true }])
    expect(skuInventory(parent, row)).toMatchObject({
      available: true,
      stock: null,
      unverified: false,
    });
  expect(
    skuInventory(parent, { is_purchasable: false, stock_quantity: 2 }).available
  ).toBe(false);
});
it('inherits strict policy even when stock tracking is off on the parent', () => {
  const strict = { manage_stock: false, effective_policy: 'serialized_strict' };
  expect(
    skuInventory(strict, { available_units: 0, stock_quantity: 8 })
  ).toMatchObject({ managed: true, available: false, stock: 0 });
  expect(
    skuInventory(strict, { available_units: 3, stock_quantity: 8 })
  ).toMatchObject({ managed: true, available: true, stock: 3 });
  expect(skuInventory(strict, { in_stock: true })).toMatchObject({
    available: false,
    unverified: true,
  });
  expect(
    skuInventory(strict, {
      inventory_tracking_policy: 'serialized_then_unlimited',
      available_units: 0,
    })
  ).toMatchObject({ managed: false, available: true });
});
it('keeps untracked products sellable unless explicitly unavailable', () => {
  expect(skuInventory({ manage_stock: false }, {})).toMatchObject({
    available: true,
    managed: false,
  });
  expect(
    skuInventory(
      { ...parent, inventory_tracking_policy: 'serialized_then_unlimited' },
      { is_purchasable: false }
    )
  ).toMatchObject({ available: false });
});
