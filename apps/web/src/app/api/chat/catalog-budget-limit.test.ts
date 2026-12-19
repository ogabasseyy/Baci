import { expect, it } from 'vitest';
import {
  catalogSearchCeiling,
  constrainSearchParamsWithBudget,
  isProductWithinBudget,
  minimumPurchaseCost,
} from './catalog-budget-limit';

it.each([
  0.25, 50_000, 300_000.99,
])('keeps fractional prices without admitting an excluded %s boundary', (amount) => {
  const budget = { amount, exclusive: true };
  const ceiling = catalogSearchCeiling(budget);
  expect(ceiling).toBeLessThan(amount);
  expect(ceiling).toBeGreaterThanOrEqual(amount - 0.01);
  expect(catalogSearchCeiling({ ...budget, exclusive: false })).toBe(amount);
});
it('retains a narrower requested range and never widens an impossible minimum', () => {
  const range = { minPrice: 120, maxPrice: 180 };
  expect(
    constrainSearchParamsWithBudget(range, { amount: 90, exclusive: false })
  ).toEqual({ minPrice: 120, maxPrice: 90 });
  expect(
    constrainSearchParamsWithBudget(range, { amount: 300, exclusive: true })
  ).toEqual(range);
  expect(range).toEqual({ minPrice: 120, maxPrice: 180 });
});
it('compares the minimum payable amount for both cards and catalogue rows', () => {
  const cap = { amount: 200, exclusive: true };
  for (const item of [
    { minimumOrderQuantity: 2 },
    { minimum_order_quantity: 2 },
    { minimum_order_quantity: 1.5 },
  ]) {
    expect(
      isProductWithinBudget(minimumPurchaseCost({ ...item, price: 100 }), cap)
    ).toBe(false);
  }
  expect(isProductWithinBudget(minimumPurchaseCost({ price: 100 }), cap)).toBe(
    true
  );
});
