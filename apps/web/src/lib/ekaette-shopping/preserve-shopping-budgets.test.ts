import { expect, it } from 'vitest';
import {
  type ShoppingPlan,
  shoppingPlanSchema,
} from '@/schemas/ekaette-shopping-plan';
import { preserveShoppingBudgets } from './preserve-shopping-budgets';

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

it.each([
  ['Show me Samsung S24 within my budget', false],
  ['Show me Samsung S24 under my budget', true],
  ['Is it still available below my budget?', true],
] as const)('honors a saved ceiling for %s', (question, exclusive) => {
  const inclusiveBudget = { ...budget, exclusive: false };
  const prior = { version: 1 as const, targets, budget: inclusiveBudget };
  const nextPlan = question.includes('Samsung')
    ? { ...plan, targets: [{ ...targets[0], model: 'galaxy s24' }] }
    : plan;

  expect(
    preserveShoppingBudgets(nextPlan, question, 'NGN', undefined, prior)?.budget
  ).toEqual({ ...inclusiveBudget, exclusive });
});

it('uses the verified original rule when an earlier turn used a stricter comparison', () => {
  const prior = { version: 1 as const, targets, budget };
  expect(
    preserveShoppingBudgets(
      plan,
      'Show it within my budget',
      'NGN',
      undefined,
      prior,
      { amount: budget.amount, exclusive: false }
    )?.budget
  ).toEqual({ ...budget, exclusive: false });
});

it('keeps an ordinal ceiling on its phone and never promotes another target’s transcript budget', () => {
  const first = { ...targets[0], budget: { ...budget, amount: 400_000 } };
  const second = {
    ...targets[0],
    model: 'Galaxy S24',
    budget: { ...budget, amount: 700_000 },
  };
  const prior = { version: 1 as const, targets: [first, second], budget: null };
  const followUp = preserveShoppingBudgets(
    { ...plan, targets: [{ ...first, reference: 0 }] },
    'Does the first one fit within my budget?',
    'NGN',
    undefined,
    prior,
    { amount: 700_000, exclusive: true }
  );
  expect(followUp).toMatchObject({ budget: null, targets: [{ reference: 0 }] });

  const next = { ...targets[0], model: 'iPhone 14', budget: undefined };
  expect(
    preserveShoppingBudgets(
      { ...plan, targets: [next] },
      'Show iPhone 14 within my budget',
      'NGN',
      undefined,
      { ...prior, targets: [first] },
      { amount: 700_000, exclusive: true }
    )?.budget
  ).toBeNull();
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

it('projects both saved targets when removing one phone’s ceiling', () => {
  const prior = {
    version: 1 as const,
    budget: null,
    targets: [
      { ...targets[0], originalBudgetExclusive: false },
      { ...targets[0], model: 'galaxy s24', originalBudgetExclusive: true },
    ],
  };
  const result = preserveShoppingBudgets(
    plan,
    'Ignore the budget for the first one; keep the second as before',
    'NGN',
    undefined,
    prior
  );
  expect(shoppingPlanSchema.parse(result)).toMatchObject({
    targets: [{ reference: 0, budget: null }, { reference: 1 }],
  });
});
it('binds each ceiling to the named model before grounding a reordered technical comparison', () => {
  const pair = ['iphone 12', 'iphone 13'].map((model, reference) => ({
    model,
    reference,
    storage: [],
    colors: [],
    conditions: [],
  }));
  const prior = { version: 1 as const, targets: pair, budget: null };
  const result = preserveShoppingBudgets(
    {
      intent: 'compare',
      priority: 'camera',
      technicalDiscussion: true,
      targets: pair,
      budget: null,
    },
    'Compare the cameras of iPhone 13 under ₦500k and iPhone 12 under ₦400k',
    'NGN',
    { amount: 500000, exclusive: true },
    prior
  );
  expect(
    result?.targets.map((t) => [t.model, t.reference, t.budget?.amount])
  ).toEqual([
    ['iphone 13', 1, 500000],
    ['iphone 12', 0, 400000],
  ]);
});
