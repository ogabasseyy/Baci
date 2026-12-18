import { expect, it } from 'vitest';
import { selectionPins } from './selection-projection';

const phone = {
  model: 'iphone 15',
  colors: ['blue'],
  storage: [128],
  conditions: [],
};
const plan = {
  intent: 'lookup' as const,
  priority: null,
  budget: null,
  targets: [{ ...phone, reference: 0 }],
};
it('retains the verified SKU only for the same saved options and reference', () => {
  const pin = { productId: 'listing', variantId: 'variant' };
  const prior = {
    version: 1 as const,
    targets: [phone],
    selectedSkus: [pin],
    budget: null,
  };
  expect(selectionPins(plan, prior, [phone], true).pins).toEqual([pin]);
  expect(
    selectionPins(plan, prior, [{ ...phone, storage: [256] }], true).pins
  ).toEqual([null]);
  expect(
    selectionPins({ ...plan, targets: [phone] }, prior, [phone], true).pins
  ).toEqual([null]);
});
