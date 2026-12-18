import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';

/** Only plan fields cross this boundary. The saved comparator stays in state. */
export function projectShoppingPlanTarget(
  {
    model,
    storage,
    colors,
    conditions,
    budget,
    unverifiedRequirements,
  }: ShoppingState['targets'][number],
  reference: number
): ShoppingPlan['targets'][number] {
  return {
    model,
    storage,
    colors,
    conditions,
    budget,
    unverifiedRequirements,
    reference,
  };
}
