import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { sameOptions } from './same-options';
export function shoppingGoal(plan: ShoppingPlan) {
  const featurePair =
    plan.intent === 'recommend' &&
    plan.targets.length === 2 &&
    plan.priority !== 'price' &&
    plan.priority !== 'storage';
  // A feature preference should not lose to a guessed library size. Explicit
  // storage is enforced separately on each target before ranking.
  const goal =
    featurePair &&
    plan.modelPreference != null &&
    plan.buyingGoal &&
    (plan.buyingGoal.use === 'everyday' ||
      plan.buyingGoal.use === 'photo_library')
      ? { ...plan.buyingGoal, preferredGB: null }
      : plan.buyingGoal;
  return { goal, featurePair };
}
export function selectionPins(
  plan: ShoppingPlan,
  prior: ShoppingState | undefined,
  targets: ShoppingState['targets'],
  semantic: boolean
) {
  const priorIndices = targets.map((target, index) => {
    const ref = plan.targets[index].reference;
    if (semantic || ref !== undefined) return ref;
    const matches = prior?.targets.flatMap((t, i) =>
      t.model === target.model ? [i] : []
    );
    return matches?.length === 1 ? matches[0] : undefined;
  });
  const pins = targets.map((target, index) => {
    const previousIndex = priorIndices[index];
    if (previousIndex === undefined) return null;
    const previous = prior?.targets[previousIndex];
    const pin = prior?.selectedSkus?.[previousIndex];
    return previous &&
      pin &&
      previous.model === target.model &&
      sameOptions(previous.storage, target.storage) &&
      sameOptions(previous.colors, target.colors) &&
      sameOptions(previous.conditions, target.conditions)
      ? pin
      : null;
  });
  return { priorIndices, pins };
}
