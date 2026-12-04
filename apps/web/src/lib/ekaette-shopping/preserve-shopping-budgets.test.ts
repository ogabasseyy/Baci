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

it.each([
  'Ignore the budget for the first one; keep the second as before',
  'Ignore the budget for iPhone 15; keep the Galaxy S24 as before',
])('only removes a scoped budget in %s', (text) => {
  const second = {
    ...targets[0],
    model: 'Galaxy S24',
    budget: { ...budget, amount: 650000 },
  };
  const prior = {
    version: 1 as const,
    targets: [...targets, second],
    budget: null,
  };
  const result = preserveShoppingBudgets(
    { ...plan, targets: [...targets, second] },
    text,
    'NGN',
    undefined,
    prior
  );
  expect(result?.targets.map((target) => target.budget)).toEqual([
    null,
    undefined,
  ]);
});

it('clears the second budget when the planner returns just that phone', () => {
  const second = { ...targets[0], model: 'Galaxy S24' };
  const prior = {
    version: 1 as const,
    targets: [...targets, second],
    budget: null,
  };
  const result = preserveShoppingBudgets(
    { ...plan, targets: [second] },
    'For the second one, ignore the budget',
    'NGN',
    undefined,
    prior
  );
  expect(result?.targets[0]?.budget).toBeNull();
});
