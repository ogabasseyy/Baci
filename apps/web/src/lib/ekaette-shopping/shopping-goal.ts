import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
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
