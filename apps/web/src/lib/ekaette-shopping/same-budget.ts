import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
export function sameBudget(
  first?: ShoppingPlan['budget'],
  second?: ShoppingPlan['budget']
) {
  return (
    first?.amount === second?.amount &&
    first?.exclusive === second?.exclusive &&
    first?.currency === second?.currency
  );
}
