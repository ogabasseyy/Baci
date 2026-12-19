import { requiresProductSelection } from '@baci/shared/lib';
import { z } from 'zod';
import { hasVariantInventory } from '@/ai/chat-catalog-inventory';
import {
  handleGetProductDetails,
  handleSearchProducts,
} from '@/ai/chat-tool-handlers';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { spendingAnswer } from '@/lib/ekaette-shopping/read-shopping-amounts';
import type { Advice } from '@/lib/ekaette-shopping/shopping-advice';
import { turnReceipt } from '@/lib/ekaette-shopping/shopping-checkpoint';
import { shoppingBrief } from '@/lib/ekaette-shopping/shopping-evidence';
import type { OgabasseyChatTurn } from './classify-ogabassey-chat-turn';
import { createChatPresentationEventCollector } from './create-chat-presentation-event-collector';
import { merchantSearchTerms } from './fast-catalog-intent';
import { renderCatalogResponse } from './fast-catalog-response';
import { fillMissingOptions } from './fill-ogabassey-phone-options';
import { getPhoneLookupSubject } from './get-phone-lookup-subject';
import { readChoiceReference } from './get-phone-option-attachment';
import {
  merchantConstraint,
  remainingAttribute,
  withoutCatalogBrand,
} from './merchant-constraint';
import { resolveMerchantOffers } from './merchant-offer';
import { minimumPurchaseCost } from './ogabassey-catalog-agent-budget';
import { parsePhoneOptions } from './ogabassey-phone-options';
import { readOgabasseyChatCardContext } from './read-ogabassey-chat-card-context';
import { readPhoneOrdinals } from './read-phone-ordinals';
import { withTimeout } from './route-helpers';

function lookupIdentity(text: string, currency: string, previous?: string) {
  const query = merchantSearchTerms(text, currency);
  const reference = query ? readChoiceReference(query) : undefined;
  const cards =
    reference === 'single' && previous
      ? readOgabasseyChatCardContext(previous)
      : null;
  // A positional reference is an address in the displayed list. An
  // unavailable address never falls back to another card or the focus.
  const position = reference ? readPhoneOrdinals(query).index : undefined;
  const selected =
    position !== undefined
      ? cards?.cards[position]
      : (cards?.focus ??
        (cards?.cards.length === 1 ? cards.cards[0] : undefined));
  const productId = z.guid().safeParse(selected?.id).data;
  return { query, reference, productId };
}

// The merchant catalog owns merchandise outside the device planner.
// This decision must be identical for an initial request and a receipt.
export function usesMerchantLookup(brief: ReturnType<typeof shoppingBrief>) {
  return (
    !brief.models.length &&
    (brief.action === 'price' ||
      brief.action === 'stock' ||
      (brief.action === 'recommend' && brief.namedMerchandise))
  );
}

// A general merchant has no closed vocabulary of product names. Resolve
// the subject inside the merchant catalogue and render verified rows
// directly. No search phrase or unknown identifier goes to a planner.
async function recoverMerchantLookup(
  request: Request,
  signal: AbortSignal,
  tenant: AgenticChatTenant,
  text: string,
  brief: ReturnType<typeof shoppingBrief>,
  previous?: string,
  boundProductId?: string
) {
  // Keep the entire product phrase local. Resolve modifiers on either
  // side of an availability predicate using the same connector as cards.
  const subject = getPhoneLookupSubject(text);
  const limit = brief.budget ?? brief.offerLimit;
  // The lookup parser owns its whole request. Only unconsumed refinements
  // can impose additional requirements on the same catalogue offer.
  const remainder = subject ? text.slice(subject.requestEnd) : text;
  const matchesAttributes = subject
    ? remainingAttribute(remainder, tenant.currencyCode)
    : undefined;
  const modifiers = Array.from(
    new Intl.Segmenter('en', { granularity: 'sentence' }).segment(remainder)
  );
  const suffix = modifiers.reduce(
    (options, { segment }, index) =>
      fillMissingOptions(
        parsePhoneOptions(subject && !index ? `it ${segment}` : segment, true),
        options
      ),
    parsePhoneOptions('', true)
  );
  const {
    query,
    reference,
    productId: displayed,
  } = lookupIdentity(text, tenant.currencyCode, previous);
  if (reference === 'group')
    return renderCatalogResponse(request, tenant, {
      events: [],
      text: 'Which item should I check first? I can verify one listing at a time.',
    });
  const productId = boundProductId ?? displayed;
  if (
    !query ||
    (reference && !productId) ||
    brief.requiresOptionClarification ||
    brief.selections?.length
  )
    return renderCatalogResponse(request, tenant, {
      events: [],
      text: 'Which item should I check? Please share its product name or the link from this store.',
    });
  // The selected ID is only a hint. Re-read the active listing using
  // the server-resolved store and discard all client-supplied facts.
  const candidates = productId
    ? [
        await handleGetProductDetails({ productId }, tenant, signal, 'throw'),
      ].filter((p) => p !== null)
    : (
        await handleSearchProducts(
          {
            query,
            ...(limit ? { maxPrice: limit.amount } : {}),
          },
          tenant,
          signal,
          'ranked-option-price'
        )
      ).products;
  const recommending = brief.action === 'recommend';
  const checkStock = brief.action === 'stock' || recommending;
  // Ranked results are candidates, never proof of the requested identity.
  const identifies = merchantConstraint(query);
  const matched = reference
    ? candidates
    : candidates.filter(
        (item) => hasVariantInventory(item) || identifies(item)
      );
  const available = await resolveMerchantOffers(
    matched,
    (item) => {
      const requirements = brief.models.length
        ? brief.options
        : fillMissingOptions(
            suffix,
            fillMissingOptions(
              brief.options,
              parsePhoneOptions(
                withoutCatalogBrand(subject?.value ?? query, item.brand)
              )
            )
          );
      return {
        models: brief.models,
        limit,
        checkStock,
        matchesAttributes:
          !reference && hasVariantInventory(item)
            ? (attrs) =>
                identifies(item, attrs) && (matchesAttributes?.(attrs) ?? true)
            : matchesAttributes,
        wifiOnly: brief.wifiOnly,
        selection:
          requirements &&
          [
            requirements.colors,
            requirements.conditions,
            requirements.storage,
          ].some((values) => values.length)
            ? requirements
            : undefined,
      };
    },
    signal
  );
  const comparable = available.toSorted(
    (a, b) => minimumPurchaseCost(a) - minimumPurchaseCost(b)
  );
  const products = recommending ? comparable.slice(0, 1) : available;
  const choice = products[0];
  const recommendation =
    choice && recommending
      ? requiresProductSelection(choice)
        ? 'I’d start with this match. Check the option you want before deciding, since the price and stock can vary by option.'
        : (choice.minimum_order_quantity ?? 1) > 1
          ? `This matches your search, but the store requires at least ${choice.minimum_order_quantity} units. Does that quantity work for you?`
          : comparable.length > 1 &&
              comparable.every((item) => item.price >= choice.price)
            ? 'I’d pick this one for value. It has the lowest listed unit price among the available matches I checked.'
            : 'I’d start with this listing. It matches your search and the store shows it in stock.'
      : undefined;
  const collector = createChatPresentationEventCollector();
  if (recommending) collector.capture('getRecommendations', products);
  else collector.capture('searchProducts', { products });
  const events = collector.getEvents();
  if (products.length && !events.length)
    throw Error('Missing catalogue presentation');
  // Quote only options that passed stock and configuration checks and
  // survived card validation. The parent price is never substituted.
  const optionPrices = new Map(
    products.filter(hasVariantInventory).map((item) => [item.id, item.price])
  );
  const shown = events.flatMap((event) => event.products);
  const formatter = new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: tenant.currencyCode,
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
  const prices = shown.flatMap((item) => {
    const verified = optionPrices.get(item.id);
    if (verified === undefined) return [];
    const price = formatter.format(verified);
    return [
      shown.length === 1
        ? `I found an in-stock option at ${price}. Open the listing to choose your options.`
        : `${item.name.replace(/\s+/gu, ' ')} has an in-stock option at ${price}.`,
    ];
  });
  const summary = prices.join('\n') || recommendation;
  return renderCatalogResponse(request, tenant, {
    events,
    catalogChecked: true,
    text:
      !events.length && checkStock && matched.length && !limit
        ? 'I couldn’t verify a matching item with enough available stock. Would you like to check an alternative?'
        : !events.length && limit
          ? 'I couldn’t verify a matching item within your spending limit, including the minimum order. Would you like to try an alternative?'
          : summary
            ? summary
            : events.length
              ? 'Here are the matching items from this store. Open a product to check its available options.'
              : 'I couldn’t verify a matching item. What product name does the store show?',
  });
}

function unavailable(request: Request, tenant: AgenticChatTenant) {
  return renderCatalogResponse(request, tenant, {
    events: [],
    unavailable: true,
    text: 'I couldn’t check this store’s catalogue just now. Store support can help verify the item.',
  });
}

// The signed-in store context owns the pending lookup. No query is
// stored with the receipt or forwarded to any planner on resumption.
export function pendingMerchantLookup(
  tenant: AgenticChatTenant,
  remainingRouteMs: () => number
) {
  // Both entry points use the original route deadline. All reads share
  // one cancellation signal and one wall-clock budget, including any
  // underlying client that fails to honour cancellation.
  async function resolve(
    request: Request,
    text: string,
    brief: ReturnType<typeof shoppingBrief>,
    previous?: string,
    productId?: string
  ) {
    const remaining = remainingRouteMs();
    if (remaining > 0 && !request.signal.aborted) {
      const signal = AbortSignal.any([
        request.signal,
        AbortSignal.timeout(remaining),
      ]);
      try {
        return await withTimeout(
          recoverMerchantLookup(
            request,
            signal,
            tenant,
            text,
            brief,
            previous,
            productId
          ),
          remaining,
          'Catalogue deadline reached'
        );
      } catch {
        // Render the same safe outage response as a failed inventory read.
      }
    }
    return unavailable(request, tenant);
  }

  const receipt = turnReceipt(tenant.merchantId, 'lookup');
  const identity = (text: string, prompt: string) =>
    JSON.stringify([tenant.currencyCode, text, prompt]);
  return {
    resolve,
    issue: (
      text: string,
      prompt: string,
      previous?: string,
      objective?: Advice
    ) =>
      receipt.issue(
        identity(text, prompt),
        lookupIdentity(text, tenant.currencyCode, previous).productId,
        objective
      ),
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
      if (!budget) return;
      const saved = await receipt.read(
        token,
        identity(original.content, prompt.content)
      );
      if (!saved) return;
      const brief = shoppingBrief(
        original.content,
        tenant.currencyCode,
        saved.objective
      );
      if (
        saved.objective &&
        (brief.action === 'compare' ||
          (brief.action === 'recommend' && !usesMerchantLookup(brief)))
      )
        return {
          decision: {
            ...brief,
            budget,
            requiresBudgetClarification: undefined,
          },
        };
      return resolve(
        request,
        original.content,
        {
          ...brief,
          budget,
          requiresBudgetClarification: undefined,
        },
        undefined,
        saved.productId
      );
    },
  };
}
