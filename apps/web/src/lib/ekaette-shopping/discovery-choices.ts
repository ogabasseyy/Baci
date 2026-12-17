import type { FastCatalogReply } from '@/app/api/chat/fast-catalog-reply';
import { catalogPhoneTitle } from '@/app/api/chat/vps-shopping-state';
import { UUID_PATTERN } from '@/lib/chatwoot/product-card-uuid-pattern';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { canonicalPhoneModel } from './canonical-phone-model';

// Derive addressable slots only from server-supplied catalogue events. Keep
// gaps for non-device cards so the displayed order cannot silently shift.
export function discoveryChoices(
  reply: FastCatalogReply,
  prior?: ShoppingState
): ShoppingState | undefined {
  const displayed = reply.events
    .flatMap((event) => event.products)
    .slice(0, 6)
    .map(({ id, name }) => {
      const target = UUID_PATTERN.test(id)
        ? catalogPhoneTitle(name)
        : undefined;
      return target ? { model: target.model, productId: id } : null;
    });
  const cards = displayed.some(Boolean);
  if (!cards && !prior?.journey) return;
  return {
    version: 1,
    budget: reply.searchBudget ?? null,
    targets: [],
    ...(cards ? { displayed } : {}),
    ...(prior?.journey ? { journey: prior.journey } : {}),
  };
}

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
    });
    productIds.push(card.productId);
  }
  if (!targets.length) return { plan, prior };
  return {
    plan: { ...plan, targets: projected },
    prior: { ...prior, displayed: undefined, targets, productIds },
  };
}
