import { expect, it } from 'vitest';
import { canAddVerifiedVariant as canAdd } from './can-add-verified-variant';

it('compares one SKU across multiple lines without capping untracked stock', () => {
  const product = {
    id: 'p',
    image: 'red',
    price: 20,
    stock: 2,
    manage_stock: true,
  };
  const row = { ...product, variantId: 'sku', quantity: 1 };
  expect(canAdd([row, row], product, 'sku', 1)).toBe(false);
  expect(canAdd([row, row], product, 'other', 1)).toBe(true);
  expect(
    canAdd([row, row], { ...product, manage_stock: false }, 'sku', 1)
  ).toBe(true);
  expect(canAdd([row], { ...product, price: 21 }, 'sku', 1)).toBe(false);
  expect(canAdd([row], { ...product, image: 'blue' }, 'sku', 1)).toBe(false);
});
