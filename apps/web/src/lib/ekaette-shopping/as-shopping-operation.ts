import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { resolveAnchor } from './choice-transition';
import type { ShoppingAction } from './shopping-action-schema';

// Read shortcuts are a server optimization. The planner always has to
// identify a target and express edits using the same lookup contract.
export function asShoppingOperation(
  action: ShoppingAction,
  prior?: ShoppingState
): ShoppingAction {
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
    (action.priority !== 'price' && action.priority !== 'stock') ||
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
  if (
    target.anchor === 'named' ||
    target.unitHealth ||
    target.availableOptions ||
    target.storage.length ||
    target.colors.length ||
    target.conditions.length ||
    target.clear?.length ||
    target.excludeConditions?.length ||
    target.comparator ||
    target.budget !== undefined ||
    target.unverifiedRequirements !== undefined
  )
    return action;
  if (
    target.anchor === 'recommendation'
      ? !(
          target.reuse?.includes('storage') &&
          target.reuse.includes('conditions')
        )
      : target.reuse?.length
  )
    return action;
  const index = resolveAnchor(target, prior);
  if (
    index == null ||
    prior.targets[index].model.toLowerCase() !== target.model.toLowerCase()
  )
    return action;
  return {
    intent: 'recheck',
    readAnchor: target.anchor,
    selectionIndex: index,
    targets: [],
    budget: null,
    priority: action.priority,
  };
}
