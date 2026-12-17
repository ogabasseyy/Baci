import type { ShoppingState } from '@/schemas/ekaette-shopping-state';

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
