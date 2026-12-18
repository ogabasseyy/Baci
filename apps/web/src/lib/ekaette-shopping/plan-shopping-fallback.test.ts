import { expect, it } from 'vitest';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { planShoppingFallback } from './plan-shopping-fallback';

const selected: ShoppingState = {
  version: 1,
  targets: [
    { model: 'iphone 15', storage: [128], colors: [], conditions: [] },
    { model: 'iphone 15', storage: [256], colors: [], conditions: [] },
  ],
  budget: null,
};

it('keeps the comparison order and distinguishes variants of the same model', () => {
  expect(
    planShoppingFallback('Price of the second one?', selected)
  ).toMatchObject({
    intent: 'lookup',
    targets: [{ model: 'iphone 15', reference: 1 }],
  });
  expect(planShoppingFallback('How much are both?', selected)).toMatchObject({
    intent: 'compare',
    targets: [{ reference: 0 }, { reference: 1 }],
  });
  expect(planShoppingFallback('How much is it?', selected)).toMatchObject({
    intent: 'clarify',
    targets: [],
  });
});

it('retries the exact comparison choice the shopper just asked about', () => {
  expect(
    planShoppingFallback('Try again', selected, 'How much is the second one?')
  ).toMatchObject({
    intent: 'lookup',
    targets: [{ model: 'iphone 15', reference: 1 }],
  });
});
