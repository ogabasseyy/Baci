import { expect, it } from 'vitest';
import { type PendingCartAdds, planVariantAdd } from './plan-variant-add';
import { product } from './shared-cart-provisioning.test-support';

it('accounts for accepted adds against the same cart snapshot only', () => {
  const pending: PendingCartAdds = new WeakMap();
  const lines: [] = [];
  const sku = { variantId: 'yellow', verifiedVariant: true };
  const phone = product({ stock: 2, manage_stock: true });
  const plan = planVariantAdd(pending, lines, phone, 2, {
    variantId: 'yellow',
  });
  expect(plan).not.toBeNull();
  plan?.(1);
  expect(planVariantAdd(pending, lines, phone, 2, sku)).toBeNull();
  expect(planVariantAdd(pending, lines, phone, 1, sku)).not.toBeNull();
  expect(
    planVariantAdd(pending, lines, { ...phone, price: 99 }, 1, sku)
  ).toBeNull();
  expect(
    planVariantAdd(pending, lines, { ...phone, image: '/red.png' }, 1, sku)
  ).toBeNull();
  expect(planVariantAdd(pending, [], phone, 2, sku)).not.toBeNull();
});
