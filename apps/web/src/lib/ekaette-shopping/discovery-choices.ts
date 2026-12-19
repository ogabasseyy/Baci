import { catalogPhoneTitle } from '@/app/api/chat/catalog-phone-title';
import type { FastCatalogReply } from '@/app/api/chat/fast-catalog-reply';
import { UUID_PATTERN } from '@/lib/chatwoot/product-card-uuid-pattern';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';

// Derive addressable slots only from server-supplied catalogue events. Keep
// gaps for non-device cards so the displayed order cannot silently shift.
export function discoveryChoices(
  reply: FastCatalogReply,
  // Only the reduced decision is accepted. The reducer owns prior state,
  // category changes and cleared axes, even when no listing was returned.
  decision?: Pick<ShoppingState, 'budget' | 'coaching' | 'journey'>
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
  const coaching = decision?.coaching;
  const cards = displayed.some(Boolean);
  const budget = reply.searchBudget ?? decision?.budget ?? null;
  if (!cards && !budget && !decision?.journey && !coaching) return;
  return {
    version: 1,
    budget,
    ...(coaching ? { coaching } : {}),
    targets: [],
    ...(cards ? { displayed } : {}),
    ...(decision?.journey ? { journey: decision.journey } : {}),
  };
}
