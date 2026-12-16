import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
export function paymentPreference(
  goal: NonNullable<ShoppingPlan['journey']>,
  prior?: ShoppingState
) {
  const { situation, creditUpdate } = goal;
  const accepted =
    creditUpdate === 'accept' &&
    situation !== 'credit_information' &&
    situation !== 'no_credit';
  const previous = prior?.journey;
  // Older checkpoints only stored the current topic, not a separate savings goal.
  const savings =
    previous?.savingsPreferred ?? previous?.situation === 'save_first';
  const journey = {
    ...(situation === 'save_first' || (savings && !accepted)
      ? { savingsPreferred: !accepted }
      : {}),
    situation,
    creditDeclined:
      situation === 'no_credit' ||
      creditUpdate === 'decline' ||
      (previous?.creditDeclined === true && !accepted),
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
