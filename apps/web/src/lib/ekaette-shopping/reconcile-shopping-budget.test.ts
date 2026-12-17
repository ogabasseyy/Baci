import { expect, it } from 'vitest';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import { reconcileShoppingBudget } from './reconcile-shopping-budget';

const budget = { amount: 500000, currency: 'NGN', exclusive: false };
const target = { model: 'pixel 8', storage: [], conditions: [], colors: [] };
const plan: ShoppingPlan = {
  intent: 'recommend',
  priority: 'price',
  targets: [target],
  budget,
};
const text = 'My budget has dropped to ₦500,000.';

it('reconciles a deferred limit with one verified amount', () => {
  expect(reconcileShoppingBudget(text, 'NGN', plan)).toMatchObject({
    invalid: false,
    price: { amount: 500000, exclusive: false },
  });
});
it.each([
  null,
  { ...plan, intent: 'other' as const },
  { ...plan, budget: { ...budget, currency: 'USD' } },
  { ...plan, budget: { ...budget, amount: 510000 } },
  { ...plan, targets: [{ ...target, budget }] },
])('refuses missing, conflicting, or target-specific plans', (candidate) => {
  expect(reconcileShoppingBudget(text, 'NGN', candidate).invalid).toBe(true);
});
it('preserves a direct bound over conflicting planner output', () => {
  expect(
    reconcileShoppingBudget('under ₦400k', 'NGN', plan).price
  ).toMatchObject({ amount: 400000, exclusive: true });
});

it.each([
  'I can spend between ₦500k and a million.',
  'My budget is at least ₦500k',
  'My budget has risen to ₦500k or more.',
])('does not invert a lower bound in %s', (latest) => {
  expect(reconcileShoppingBudget(latest, 'NGN', plan).invalid).toBe(true);
});

it.each([
  'My minimum budget right now is ₦500k.',
  "My budget hasn't dropped to ₦500k.",
  'My budget in USD is 500k.',
  'My budget is now above or equal to ₦500k.',
])('keeps ambiguous declarations unverified for %s', (latest) => {
  expect(reconcileShoppingBudget(latest, 'NGN', plan).invalid).toBe(true);
});
