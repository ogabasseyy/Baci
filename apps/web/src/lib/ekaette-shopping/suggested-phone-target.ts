import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { groundedPhoneOptions } from './grounded-phone-options';
import { referencedConfiguration } from './read-phone-option-evidence';

// Resolve a soft suggestion against the active set. A pinned SKU or a
// conflicting hard preference always wins. Never copy price or inventory.
export function suggestedPhoneTarget(prior?: ShoppingState, index?: number) {
  const pick = prior?.suggestion;
  if (!prior || !pick || index !== pick.index || prior.selectedSkus?.[index])
    return;
  const saved = prior.targets[index];
  if (
    !saved ||
    (saved.storage.length && !saved.storage.includes(pick.gb)) ||
    (saved.conditions.length &&
      pick.condition &&
      !saved.conditions.includes(pick.condition))
  )
    return;
  return {
    ...saved,
    storage: [pick.gb],
    conditions: pick.condition ? [pick.condition] : saved.conditions,
  };
}

// A suggested variant scopes this lookup. Persist only the shopper's own filters.
export function savedLookupTargets(
  targets: ShoppingState['targets'],
  plan: ShoppingPlan,
  prior: ShoppingState | undefined,
  message: string
) {
  const [item] = plan.targets;
  if (
    plan.intent !== 'lookup' ||
    targets.length !== 1 ||
    item?.reference === undefined ||
    !prior ||
    !referencedConfiguration(message)
  )
    return targets;
  const pick = suggestedPhoneTarget(prior, item.reference);
  const previous = prior.targets[item.reference];
  const [target] = targets;
  if (!pick || previous?.model !== target.model) return targets;
  const options = groundedPhoneOptions(message, item, true, true);
  return [
    {
      ...target,
      storage:
        !options.storage.length &&
        target.storage.length === 1 &&
        target.storage[0] === pick.storage[0]
          ? previous.storage
          : target.storage,
      conditions:
        !options.conditions.length &&
        target.conditions.length === 1 &&
        target.conditions[0] === pick.conditions[0]
          ? previous.conditions
          : target.conditions,
    },
  ];
}
