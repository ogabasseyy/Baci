import { expect, it } from 'vitest';
import { getOgabasseyComparisonBudgets } from './get-ogabassey-comparison-budgets';

const firstPhone = 'Compare iPhone 16';

it('applies a budget after the first model only to that operand', () => {
  expect(
    getOgabasseyComparisonBudgets(
      [`${firstPhone} under ₦550,000`, 'with Galaxy S22 Ultra'],
      firstPhone.length,
      'NGN'
    )
  ).toEqual([{ amount: 550000, exclusive: true }, undefined]);
});

it('leaves a trailing shared budget for the usual conversation budget resolver', () => {
  expect(
    getOgabasseyComparisonBudgets(
      [firstPhone, 'with Galaxy S22 Ultra under ₦550,000'],
      firstPhone.length,
      'NGN'
    )
  ).toBeUndefined();
});

it('applies a relative-clause budget only to the second operand', () => {
  expect(
    getOgabasseyComparisonBudgets(
      [firstPhone, 'with Galaxy S22 Ultra, which must be under ₦550,000'],
      firstPhone.length,
      'NGN'
    )
  ).toEqual([undefined, { amount: 550000, exclusive: true }]);
});

it('rejects an unresolvable currency in a scoped operand budget', () => {
  expect(
    getOgabasseyComparisonBudgets(
      [`${firstPhone} under $550`, 'with Galaxy S22 Ultra'],
      firstPhone.length,
      'NGN'
    )
  ).toBeNull();
});
