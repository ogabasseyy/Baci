import { handleSearchProducts } from '@/ai/chat-tool-handlers';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { spendingAnswer } from '@/lib/ekaette-shopping/read-shopping-amounts';
import { turnReceipt } from '@/lib/ekaette-shopping/shopping-checkpoint';
import { shoppingBrief } from '@/lib/ekaette-shopping/shopping-evidence';
import type { OgabasseyChatTurn } from './classify-ogabassey-chat-turn';
import { createChatPresentationEventCollector } from './create-chat-presentation-event-collector';
import { eligibleListing } from './eligible-listing';
import { catalogSearchTerms } from './fast-catalog-intent';
import { renderCatalogResponse } from './fast-catalog-response';
import { fillMissingOptions } from './fill-ogabassey-phone-options';
import {
  getPhoneLookupSubject,
  merchantLookupSubject,
} from './get-phone-lookup-subject';
import { parsePhoneOptions } from './ogabassey-phone-options';

// A general merchant has no closed vocabulary of product names. Resolve
// the subject inside the merchant catalogue and render verified rows
// directly. No search phrase or unknown identifier goes to a planner.
export async function recoverMerchantLookup(
  request: Request,
  tenant: AgenticChatTenant,
  text: string,
  brief: ReturnType<typeof shoppingBrief>
) {
  // Keep the entire product phrase local. Resolve modifiers on either
  // side of an availability predicate using the same connector as cards.
  const requestText =
    Array.from(
      new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text)
    )[0]?.segment ?? '';
  const subject = getPhoneLookupSubject(requestText);
  const selection =
    subject && !brief.models.length
      ? fillMissingOptions(
          brief.options,
          fillMissingOptions(
            parsePhoneOptions(subject.value),
            parsePhoneOptions(`it ${requestText.slice(subject.end)}`, true)
          )
        )
      : brief.options;
  const query =
    merchantLookupSubject(text, tenant.currencyCode) ??
    catalogSearchTerms(text);
  if (!query || brief.requiresOptionClarification || brief.selections?.length)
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
    const products = result.products.filter(
      eligibleListing({
        models: brief.models,
        limit: brief.budget,
        selection: Object.values(selection).some((values) => values.length)
          ? selection
          : undefined,
      })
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

// The signed-in store context owns the pending lookup. No query is
// stored with the receipt or forwarded to any planner on resumption.
export function pendingMerchantLookup(tenant: AgenticChatTenant) {
  const receipt = turnReceipt(tenant.merchantId, 'lookup');
  const identity = (text: string, prompt: string) =>
    JSON.stringify([tenant.currencyCode, text, prompt]);
  return {
    issue: (text: string, prompt: string) =>
      receipt.issue(identity(text, prompt)),
    async resume(request: Request, history: readonly OgabasseyChatTurn[]) {
      const token = request.headers.get('x-baci-shopping-state');
      const [original, prompt, answer] = history.slice(-3);
      if (
        !token ||
        original?.role !== 'user' ||
        prompt?.role !== 'assistant' ||
        answer?.role !== 'user'
      )
        return;
      const budget = spendingAnswer(answer.content, tenant.currencyCode);
      if (
        !budget ||
        !(await receipt.verifies(
          token,
          identity(original.content, prompt.content)
        ))
      )
        return;
      const brief = shoppingBrief(original.content, tenant.currencyCode);
      return recoverMerchantLookup(request, tenant, original.content, {
        ...brief,
        budget,
        requiresBudgetClarification: undefined,
      });
    },
  };
}
