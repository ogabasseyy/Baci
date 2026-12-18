import type { ShoppingAction } from '@/schemas/ekaette-shopping-action';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { canonicalPhoneModel } from './canonical-phone-model';
import { resolveAnchor } from './resolve-anchor';
import { sameBudget } from './same-budget';
import { sameOptions } from './same-options';
import { suggestedPhoneTarget } from './suggested-phone-target';

// Read shortcuts are a server optimization. The planner always has to
// identify a target and express edits using the same lookup contract.
export function asShoppingOperation(
  proposal: ShoppingAction & { unchangedSelection?: boolean },
  prior?: ShoppingState
): ShoppingAction {
  const { unchangedSelection, ...proposed } = proposal;
  // Providers can echo the shared limit on any operation. A bound is
  // identical only if the amount, currency and inclusive flag all match.
  const commonItemLimit =
    prior &&
    !prior.budget &&
    prior.targets.length > 0 &&
    proposed.targets.every((t) => t.anchor !== 'named') &&
    prior.targets.every((t) => sameBudget(proposed.budget, t.budget));
  const action =
    proposed.budget &&
    proposed.intent !== 'clarify' &&
    proposed.targets.every((t) => t.anchor !== 'named') &&
    !proposed.targets.some((t) => t.budget === null) &&
    (sameBudget(proposed.budget, prior?.budget) || commonItemLimit) &&
    !proposed.clearBudget
      ? { ...proposed, budget: null }
      : proposed;
  if (
    action.intent === 'recommend' &&
    action.buyingGoal?.explain &&
    !action.targets.length
  ) {
    const suggestion = prior?.suggestion;
    if (
      !prior ||
      !suggestion ||
      !prior.productIds?.[suggestion.index] ||
      action.clearBudget ||
      action.budget ||
      action.unverifiedRequirements
    ) {
      return { intent: 'clarify', budget: null, priority: null, targets: [] };
    }
    return {
      ...action,
      targets: prior.targets.map(({ model }, reference) => ({
        model,
        reference,
        anchor: 'saved',
        colors: [],
        conditions: [],
        storage: [],
      })),
    };
  }
  if (
    !prior ||
    action.intent !== 'lookup' ||
    action.targets.length !== 1 ||
    (action.priority !== 'price' &&
      action.priority !== 'stock' &&
      action.priority != null) ||
    action.budget ||
    action.needsBudget ||
    action.clearBudget ||
    action.technicalDiscussion ||
    action.unitHealth ||
    action.buyingGoal ||
    action.unverifiedRequirements !== undefined ||
    action.decisionNeed ||
    action.researchFocus
  )
    return action;
  const [target] = action.targets;
  const index = resolveAnchor(target, prior);
  const pick =
    unchangedSelection && target.anchor === 'recommendation' && index != null
      ? suggestedPhoneTarget(prior, index)
      : undefined;
  // A provider may echo only one field of the suggestion. Check any
  // supplied fields against the same offer, then read the whole listing.
  const hasEdits = (['storage', 'colors', 'conditions'] as const).some(
    (axis) =>
      target[axis].length && (!pick || !sameOptions(target[axis], pick[axis]))
  );
  if (
    target.anchor === 'named' ||
    target.unitHealth ||
    target.availableOptions ||
    target.adoptCondition ||
    hasEdits ||
    target.clear?.length ||
    target.excludeConditions?.length ||
    target.comparator ||
    target.budget !== undefined ||
    target.unverifiedRequirements !== undefined
  )
    return action;
  // An unchanged read addresses the stored selection as a whole. The
  // provider must not need to reconstruct its size or condition to read it.
  if (target.anchor !== 'recommendation' && target.reuse?.length) return action;
  if (
    index == null ||
    !canonicalPhoneModel(target.model) ||
    canonicalPhoneModel(prior.targets[index].model) !==
      canonicalPhoneModel(target.model)
  )
    return action;
  // No edits is ambiguous. A recheck requires affirmative planner evidence
  // that the shopper only wants facts about this unchanged selection.
  if (unchangedSelection !== true)
    return { intent: 'clarify', targets: [], budget: null, priority: null };
  return {
    intent: 'recheck',
    readAnchor: target.anchor,
    selectionIndex: index,
    targets: [],
    budget: null,
    priority: action.priority,
  };
}
