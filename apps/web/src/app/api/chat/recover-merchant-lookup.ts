import { handleSearchProducts } from '@/ai/chat-tool-handlers';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import type { shoppingBrief } from '@/lib/ekaette-shopping/shopping-evidence';
import { createChatPresentationEventCollector } from './create-chat-presentation-event-collector';
import { catalogSearchTerms } from './fast-catalog-intent';
import { renderCatalogResponse } from './fast-catalog-response';
import { getPhoneLookupSubject } from './get-phone-lookup-subject';
import { isProductWithinBudget } from './ogabassey-catalog-agent-budget';

// A general merchant has no closed vocabulary of product names. Resolve
// the subject inside the merchant catalogue and render verified rows
// directly. No search phrase or unknown identifier goes to a planner.
export async function recoverMerchantLookup(
  request: Request,
  tenant: AgenticChatTenant,
  text: string,
  brief: ReturnType<typeof shoppingBrief>
) {
  const subject = getPhoneLookupSubject(text)?.value ?? text;
  const query = catalogSearchTerms(subject);
  if (!query || Object.values(brief.options).some((values) => values.length))
    return renderCatalogResponse(request, tenant, {
      events: [],
      text: 'Which item should I check? Please share its product name or the link from this store.',
    });
  try {
    const result = await handleSearchProducts(
      { query, ...(brief.budget ? { maxPrice: brief.budget.amount } : {}) },
      tenant,
      request.signal
    );
    const products = result.products.filter((p) =>
      isProductWithinBudget(p.price, brief.budget)
    );
    const collector = createChatPresentationEventCollector();
    collector.capture('searchProducts', { products });
    const events = collector.getEvents();
    if (products.length && !events.length)
      throw Error('Missing catalogue presentation');
    return renderCatalogResponse(request, tenant, {
      events,
      catalogChecked: true,
      text: events.length
        ? 'Here are the matching items from this store. Open a product to check its available options.'
        : 'I couldn’t verify a matching item. What product name does the store show?',
    });
  } catch {
    return renderCatalogResponse(request, tenant, {
      events: [],
      unavailable: true,
      text: 'I couldn’t check this store’s catalogue just now. Store support can help verify the item.',
    });
  }
}
