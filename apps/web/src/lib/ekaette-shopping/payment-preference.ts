import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
export function paymentPreference(
  goal: NonNullable<ShoppingPlan['journey']>,
  prior?: ShoppingState
) {
  const { situation, creditDeclined, reopensCredit } = goal;
  const reconsidered =
    reopensCredit &&
    (situation === 'instalments' || situation === 'compare_plans');
  const journey = {
    situation,
    creditDeclined:
      situation === 'no_credit' ||
      creditDeclined ||
      (prior?.journey?.creditDeclined === true && !reconsidered),
  };
  const state = {
    version: 1,
    targets: [],
    budget: null,
    ...prior,
    journey,
  } satisfies ShoppingState;
  return state;
}
