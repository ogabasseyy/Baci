import { expect, it } from 'vitest';
import { analyzeFastCatalogBudget } from '@/app/api/chat/fast-catalog-budget';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import {
  preserveShoppingBudgets,
  stripShoppingBudgetRemoval,
} from './preserve-shopping-budgets';

it.each([
  'Show it again with no price limit',
  'Show it again without a budget',
])('clears the prior budget in %s', (text) => {
  const prior = { version: 1 as const, targets, budget };
  expect(
    preserveShoppingBudgets(plan, text, 'NGN', undefined, prior)?.budget
  ).toBeNull();
});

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

it('does not require an amount when the shopper is removing a budget', () => {
  const text = 'Ignore the budget for the first one; keep the second as before';
  expect(
    analyzeFastCatalogBudget(stripShoppingBudgetRemoval(text), 'NGN')
  ).toMatchObject({
    invalid: false,
  });
});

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

it('drops the shared ceiling when the shopper names a different phone', () => {
  const prior = { version: 1 as const, targets, budget };
  const galaxy = { ...targets[0], model: 'Galaxy S24' };
  expect(
    preserveShoppingBudgets(
      { ...plan, targets: [galaxy] },
      'Show me Galaxy S24',
      'NGN',
      undefined,
      prior
    )
  ).toMatchObject({ budget: null, targets: [{ budget: undefined }] });
});

it('keeps the old ceiling on the retained phone when a comparison adds a model', () => {
  const existing = { ...targets[0], model: 'iphone 15', budget: undefined };
  const galaxy = { ...targets[0], model: 'Galaxy S24', budget: undefined };
  const prior = { version: 1 as const, targets: [existing], budget };
  expect(
    preserveShoppingBudgets(
      {
        ...plan,
        intent: 'compare',
        targets: [{ ...existing, reference: 0 }, galaxy],
      },
      'Compare it with Galaxy S24',
      'NGN',
      undefined,
      prior
    )
  ).toMatchObject({
    budget: null,
    targets: [{ budget }, { budget: undefined }],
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

it('keeps both choices when the shopper explicitly preserves the other phone', () => {
  const second = { ...targets[0], model: 'Galaxy S24' };
  const prior = {
    version: 1 as const,
    targets: [...targets, second],
    budget: null,
  };
  const result = preserveShoppingBudgets(
    { ...plan, targets: [{ ...second, reference: 1 }] },
    'Ignore the budget for the first one; keep the second as before',
    'NGN',
    undefined,
    prior
  );
  expect(result).toMatchObject({
    intent: 'compare',
    targets: [{ model: 'iPhone 15', budget: null }, { model: 'Galaxy S24' }],
  });
});

it('retains a shared ceiling only on the phone whose limit was kept', () => {
  const other = { ...targets[0], model: 'Galaxy S24', budget: undefined };
  const prior = {
    version: 1 as const,
    targets: [{ ...targets[0], budget: undefined }, other],
    budget,
  };
  const result = preserveShoppingBudgets(
    { ...plan, targets: prior.targets },
    'Ignore the budget for the first one; keep the second as before',
    'NGN',
    undefined,
    prior
  );
  expect(result?.budget).toBeNull();
  expect(result?.targets.map((target) => target.budget)).toEqual([
    null,
    budget,
  ]);
});

it('preserves both limits when one phone is named and the other is referenced', () => {
  const pair = [targets[0], { ...targets[0], model: 'Galaxy S24' }];
  const result = preserveShoppingBudgets(
    { ...plan, targets: pair, intent: 'compare' },
    'Compare them, keep the first under ₦500,000 and Galaxy S24 under ₦700,000',
    'NGN',
    { amount: 700000, exclusive: true },
    { version: 1, targets: pair, budget: null }
  );
  expect(result?.targets.map((target) => target.budget?.amount)).toEqual([
    500000, 700000,
  ]);
});
