import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import type { ResolvedAction } from './resolve-shopping-action';
import { sameBudget } from './same-budget';
import { suggestedPhoneTarget } from './suggested-phone-target';

// A read or refinement of one option in a comparison does not start a new
// comparison. Reattach by the original reference AND fresh listing identity.
export function rememberCheckedChoice(
  prior: ShoppingState | undefined,
  action: ResolvedAction,
  next: ShoppingState
): ShoppingState {
  const { plan } = action;
  if (
    !prior ||
    plan.intent !== 'lookup' ||
    next.targets.length !== 1 ||
    (!action.untouchedBudget && !sameBudget(prior.budget, next.budget))
  )
    return next;
  const index = plan.targets[0]?.reference;
  const id = next.productIds?.[0];
  if (
    index === undefined ||
    !id ||
    prior.productIds?.[index] !== id ||
    !prior.targets[index]
  )
    return next;
  const targets = prior.targets.map((t) =>
    action.untouchedBudget && !t.budget
      ? { ...t, budget: action.untouchedBudget }
      : t
  );
  targets[index] = next.targets[0];
  const pins = prior.targets.map((_, i) =>
    i === index
      ? (next.selectedSkus?.[0] ?? null)
      : (prior.selectedSkus?.[i] ?? null)
  );
  const state: ShoppingState = {
    version: 1,
    budget: next.budget,
    productIds: prior.productIds,
    targets,
    focusedIndex: index,
    ...(pins.some(Boolean) ? { selectedSkus: pins } : {}),
    ...(prior.journey ? { journey: prior.journey } : {}),
    ...(prior.priority ? { priority: prior.priority } : {}),
  };
  const pick = prior.suggestion;
  // Recommendations are soft references, never prices, guarantees or SKU pins.
  if (
    pick &&
    suggestedPhoneTarget({ ...state, suggestion: pick }, pick.index) &&
    (pick.index !== index ||
      sameBudget(prior.targets[index].budget, targets[index].budget))
  )
    state.suggestion = pick;
  return state;
}
