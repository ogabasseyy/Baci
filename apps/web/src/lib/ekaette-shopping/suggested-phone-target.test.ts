import { expect, it } from 'vitest';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { suggestedPhoneTarget } from './suggested-phone-target';

const phone = {
  model: 'pixel 8',
  storage: [],
  colors: ['green'],
  conditions: [],
};
const prior: ShoppingState = {
  version: 1,
  targets: [phone],
  budget: null,
  suggestion: { index: 0, gb: 128, condition: 'used' },
};

it('applies a soft suggestion without changing saved preferences', () => {
  expect(suggestedPhoneTarget(prior, 0)).toEqual({
    ...phone,
    storage: [128],
    conditions: ['used'],
  });
  expect(phone.storage).toEqual([]);
});
it('respects the selected SKU and hard preferences', () => {
  const id = '61e67433-b3b8-42ec-8875-c83e0e7f377a';
  expect(
    suggestedPhoneTarget(
      { ...prior, selectedSkus: [{ productId: id, variantId: id }] },
      0
    )
  ).toBeUndefined();
  expect(
    suggestedPhoneTarget(
      { ...prior, targets: [{ ...phone, storage: [256] }] },
      0
    )
  ).toBeUndefined();
  expect(
    suggestedPhoneTarget(
      { ...prior, targets: [{ ...phone, conditions: ['new'] }] },
      0
    )
  ).toBeUndefined();
});
it('requires a matching active target', () => {
  expect(suggestedPhoneTarget(prior, 1)).toBeUndefined();
  expect(suggestedPhoneTarget({ ...prior, targets: [] }, 0)).toBeUndefined();
});
