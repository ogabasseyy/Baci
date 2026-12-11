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
