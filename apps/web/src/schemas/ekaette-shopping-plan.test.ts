import { expect, it } from 'vitest';
import { shoppingPlanSchema } from './ekaette-shopping-plan';

const target = {
  model: ' iPhone 15 ',
  storage: [16, 16384],
  colors: [' Deep Purple '],
  conditions: ['used'],
  reference: 1,
};
const plan = {
  intent: 'lookup',
  targets: [target],
  budget: { currency: 'NGN', amount: 1e9, exclusive: true },
  priority: 'stock',
};

it('accepts valid limits and normalizes model and color labels', () => {
  expect(shoppingPlanSchema.parse(plan).targets[0]).toEqual({
    ...target,
    model: 'iPhone 15',
    colors: ['deep purple'],
  });
});

it.each([
  { targets: [target, target, target] },
  { targets: [{ ...target, storage: [15] }] },
  { targets: [{ ...target, storage: [16385] }] },
  { targets: [{ ...target, conditions: ['refurbished'] }] },
  { targets: [{ ...target, reference: 2 }] },
  { targets: [{ ...target, productId: 'untrusted' }] },
  { budget: { ...plan.budget, currency: 'ngn' } },
  { budget: { ...plan.budget, amount: 0 } },
  { budget: { ...plan.budget, amount: 1e9 + 1 } },
  { priority: 'discount' },
])('rejects invalid planner data %j', (override) => {
  expect(shoppingPlanSchema.safeParse({ ...plan, ...override }).success).toBe(
    false
  );
});
it('requires a single current-turn credit decision and rejects legacy preference flags', () => {
  const question = {
    ...plan,
    intent: 'payment_help',
    targets: [],
    budget: null,
    priority: null,
  };
  const choice = { situation: 'compare_plans', creditUpdate: 'unchanged' };
  expect(
    shoppingPlanSchema.safeParse({ ...question, journey: choice }).success
  ).toBe(true);
  for (const journey of [
    { ...choice, creditDeclined: true },
    { situation: 'compare_plans' },
    { situation: 'need_now', reopensCredit: true, creditDeclined: true },
  ]) {
    expect(shoppingPlanSchema.safeParse({ ...question, journey }).success).toBe(
      false
    );
  }
});
it('accepts a short inspection reason without links, money or identifiers', () => {
  const advice = {
    ...plan,
    intent: 'advice',
    checks: ['battery'],
    targets: [],
    priority: null,
    budget: null,
  };
  expect(
    shoppingPlanSchema.parse({
      ...advice,
      practicalAdvice: 'Long days out make battery life important.',
    }).practicalAdvice
  ).toContain('Long days');
  for (const practicalAdvice of [
    '₦5000',
    'https://example.com',
    'me@example.com',
    '123456789',
    'x'.repeat(241),
  ])
    expect(
      shoppingPlanSchema.parse({ ...advice, practicalAdvice }).practicalAdvice
    ).toBeUndefined();
});
