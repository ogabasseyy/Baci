import { expect, it } from 'vitest';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import { preserveShoppingBudgets } from './preserve-shopping-budgets';

const budget = { amount: 550000, currency: 'NGN', exclusive: true };
const targets = [
  { model: 'iPhone 15', storage: [], colors: [], conditions: [], budget },
];
const plan: ShoppingPlan = {
  intent: 'lookup',
  targets,
  budget,
  priority: 'stock',
};

it('clears prior limits only when the shopper removes them', () => {
  const prior = { version: 1 as const, targets, budget };
  expect(
    preserveShoppingBudgets(plan, 'Is it in stock?', 'NGN', undefined, prior)
      ?.budget
  ).toEqual(budget);
  expect(
    preserveShoppingBudgets(plan, 'Any price is fine', 'NGN', undefined, prior)
  ).toMatchObject({
    budget: null,
    targets: [{ budget: null }],
  });
});
