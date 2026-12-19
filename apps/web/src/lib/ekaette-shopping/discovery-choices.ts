import { catalogPhoneTitle } from '@/app/api/chat/catalog-phone-title';
import type { FastCatalogReply } from '@/app/api/chat/fast-catalog-reply';
import { listingFamily } from '@/app/api/chat/merchant-offer';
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
  const products = reply.events.flatMap((event) => event.products).slice(0, 6);
  const displayed = products.map(({ id, name }) => {
    const target = UUID_PATTERN.test(id) ? catalogPhoneTitle(name) : undefined;
    return target ? { model: target.model, productId: id } : null;
  });
  const families = products.map((p) =>
    listingFamily({ category: p.category ?? null, name: p.name })
  );
  const family = families.find((f) => f === 'laptops' || f === 'tablets');
  const catalogue =
    family && !displayed.some(Boolean)
      ? {
          family,
          slots: products.map((p, i) =>
            family === families[i] &&
            UUID_PATTERN.test(p.id) &&
            (!p.selection?.variant_id ||
              UUID_PATTERN.test(p.selection.variant_id))
              ? {
                  productId: p.id,
                  ...(p.selection?.variant_id
                    ? { variantId: p.selection.variant_id }
                    : {}),
                }
              : null
          ),
        }
      : undefined;
  const coaching = decision?.coaching;
  const cards = displayed.some(Boolean);
  const budget = reply.searchBudget ?? decision?.budget ?? null;
  const addressed = catalogue?.slots.some(Boolean);
  if (!cards && !addressed && !budget && !decision?.journey && !coaching)
    return;
  return {
    version: 1,
    ...(addressed ? { catalogue } : {}),
    budget,
    ...(coaching ? { coaching } : {}),
    targets: [],
    ...(cards ? { displayed } : {}),
    ...(decision?.journey ? { journey: decision.journey } : {}),
  };
}
