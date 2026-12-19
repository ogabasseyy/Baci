import { catalogPhoneTitle } from '@/app/api/chat/catalog-phone-title';
import type { FastCatalogReply } from '@/app/api/chat/fast-catalog-reply';
import { UUID_PATTERN } from '@/lib/chatwoot/product-card-uuid-pattern';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';

// Derive addressable slots only from server-supplied catalogue events. Keep
// gaps for non-device cards so the displayed order cannot silently shift.
export function discoveryChoices(
  reply: FastCatalogReply,
  prior?: ShoppingState,
  continuing = false,
  clear: ('storage' | 'colors' | 'conditions')[] = []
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
  const coaching =
    continuing && prior?.coaching
      ? withdrawRequirements(prior.coaching, clear)
      : undefined;
  const cards = displayed.some(Boolean);
  const budget =
    reply.searchBudget ?? (continuing ? (prior?.budget ?? null) : null);
  if (!cards && !budget && !prior?.journey && !coaching) return;
  return {
    version: 1,
    budget,
    ...(coaching ? { coaching } : {}),
    targets: [],
    ...(cards ? { displayed } : {}),
    ...(prior?.journey ? { journey: prior.journey } : {}),
  };
}

export function withdrawRequirements(
  previous: NonNullable<ShoppingState['coaching']>,
  clear: ('storage' | 'colors' | 'conditions')[] = []
) {
  const coaching = { ...previous };
  if (clear.length) {
    const requirements = { ...coaching.requirements };
    for (const axis of clear) delete requirements[axis];
    coaching.requirements = requirements;
    coaching.pendingAxes = coaching.pendingAxes?.filter(
      (axis) => !clear.includes(axis)
    );
  }
  return coaching;
}
