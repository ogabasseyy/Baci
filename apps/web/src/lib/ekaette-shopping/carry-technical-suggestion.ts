import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';

export function sameOptions(
  first: readonly (string | number)[],
  second: readonly (string | number)[]
) {
  return (
    first.length === second.length &&
    first.every((value) => second.includes(value))
  );
}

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

export function carryTechnicalSuggestion(
  plan: ShoppingPlan,
  targets: ShoppingState['targets'],
  priorIndices: readonly (number | undefined)[],
  prior?: ShoppingState
) {
  // A technical detour can reorder the same comparison. Preserve the
  // recommendation only for an unambiguous one-to-one mapping of all choices.
  const previousIndex = prior?.suggestion?.index;
  const pickIndex =
    previousIndex === undefined ? -1 : priorIndices.indexOf(previousIndex);
  const carry =
    plan.intent === 'compare' &&
    plan.technicalDiscussion &&
    pickIndex >= 0 &&
    prior?.targets.length === targets.length &&
    new Set(priorIndices).size === targets.length &&
    sameBudget(prior.budget, plan.budget) &&
    targets.every((target, index) => {
      const ref = priorIndices[index];
      if (ref === undefined || !prior.productIds?.[ref]) return false;
      const old = prior.targets[ref];
      return (
        old &&
        !old.unverifiedRequirements &&
        !target.unverifiedRequirements &&
        old.model === target.model &&
        sameBudget(old.budget, target.budget) &&
        sameOptions(old.storage, target.storage) &&
        sameOptions(old.colors, target.colors) &&
        sameOptions(old.conditions, target.conditions)
      );
    });

  return carry && prior?.suggestion
    ? { ...prior.suggestion, index: pickIndex }
    : undefined;
}
