import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { suggestedPhoneTarget } from './suggested-phone-target';

// Resolve a single link from the plan to the active choice. Prior state can
// supply preferences, never proof of identity, price, or availability.
export function resolveLookupReference(
  plan?: ShoppingPlan | null,
  prior?: ShoppingState
) {
  if (!prior || plan?.intent !== 'lookup' || plan.targets.length !== 1) return;
  const [target] = plan.targets;
  const index = target.reference;
  if (
    index === undefined ||
    prior.targets[index]?.model !== target.model.toLowerCase()
  )
    return;
  if (
    prior.targets.length !== 1 &&
    index !== (prior.focusedIndex ?? prior.suggestion?.index)
  )
    return;
  const suggested = suggestedPhoneTarget(prior, index);
  return { index, suggested };
}
