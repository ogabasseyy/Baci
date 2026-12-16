import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
export function paymentPreference(
  goal: NonNullable<ShoppingPlan['journey']>,
  prior?: ShoppingState
) {
  const { situation, creditUpdate } = goal;
  const journey = {
    situation,
    creditDeclined:
      situation === 'no_credit' ||
      creditUpdate === 'decline' ||
      (prior?.journey?.creditDeclined === true && creditUpdate !== 'accept'),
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
