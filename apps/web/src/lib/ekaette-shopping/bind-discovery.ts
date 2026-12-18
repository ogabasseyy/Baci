import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { canonicalPhoneModel } from './canonical-phone-model';
// Narrow discovery references to the requested candidates before applying
// any edits. The catalog must still reread every referenced product.
export function bindDiscovery(plan: ShoppingPlan, prior?: ShoppingState) {
  if (!prior?.displayed || prior.targets.length) return { plan, prior };
  const targets: ShoppingState['targets'] = [];
  const productIds: string[] = [];
  const slots = new Set<number>();
  const projected = [];
  for (const item of plan.targets) {
    const slot = item.reference;
    if (slot === undefined) {
      projected.push(item);
      continue;
    }
    const card = prior.displayed[slot];
    if (
      !card ||
      slots.has(slot) ||
      canonicalPhoneModel(item.model) !== card.model
    )
      return;
    slots.add(slot);
    projected.push({ ...item, reference: targets.length });
    targets.push({
      model: card.model,
      colors: [],
      storage: [],
      conditions: [],
      ...(plan.continuesDecision ? prior.coaching?.requirements : {}),
    });
    productIds.push(card.productId);
  }
  if (!targets.length) return { plan, prior };
  return {
    plan: { ...plan, targets: projected },
    prior: { ...prior, displayed: undefined, targets, productIds },
  };
}
