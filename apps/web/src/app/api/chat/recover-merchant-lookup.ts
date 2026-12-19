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
import { catalogSearchTerms, merchantSearchTerms } from './fast-catalog-intent';
import { catalogMatchesModel } from './fast-catalog-model';
import { renderCatalogResponse } from './fast-catalog-response';
import { fillMissingOptions } from './fill-ogabassey-phone-options';
import { getPhoneLookupSubject } from './get-phone-lookup-subject';
import { readChoiceReference } from './get-phone-option-attachment';
import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';
import { resolveMerchantOffers } from './merchant-offer';
import { minimumPurchaseCost } from './ogabassey-catalog-agent-budget';
import { parsePhoneOptions } from './ogabassey-phone-options';
import { omitPhoneOptions } from './omit-phone-options';
import { readOgabasseyChatCardContext } from './read-ogabassey-chat-card-context';
import { readPhoneOrdinals } from './read-phone-ordinals';

// Catalogue fields establish product identity. Compare complete tokens so a
// longer title can identify the same product, but a model suffix cannot
// consume a different SKU. Only modifiers outside the identity are options.
function includesIdentity(title: string, query: string) {
  const words = (value: string) =>
    Array.from(
      new Intl.Segmenter('en', { granularity: 'word' }).segment(
        value.normalize('NFKC').toLowerCase()
      )
    )
      .filter((s) => s.isWordLike)
      .map((s) => s.segment);
  const terms = words(query);
  const listing = words(title);
  return (
    terms.length > 0 &&
    listing.some((_, i) => terms.every((term, j) => term === listing[i + j]))
  );
}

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

function merchantConstraint(query: string) {
  const models = matchOgabasseyPhoneModels(query).map((m) => m.model);
  // A colour or capacity may belong to a child SKU, not its parent.
  // Keep a literal name as an alternative for brands containing option
  // words. The remaining constraints must be satisfied by the same offer.
  const subject = catalogSearchTerms(query, true) || query;
  const identity = omitPhoneOptions(subject).trim();
  return (item: {
    name: string;
    brand: string | null;
    category: string | null;
  }) => {
    const category = item.category?.trim() ?? '';
    const label = category.endsWith('s') ? category.slice(0, -1) : category;
    const metadata = [item.brand, category, label].filter(Boolean).join(' ');
    if (
      !catalogMatchesModel(subject, item.name, metadata) &&
      (!identity || !catalogMatchesModel(identity, item.name, metadata))
    )
      return false;
    const actual = matchOgabasseyPhoneModels(item.name);
    return models.every((model) => actual.some((m) => m.model === model));
  };
}

// A general merchant has no closed vocabulary of product names. Resolve
// the subject inside the merchant catalogue and render verified rows
// directly. No search phrase or unknown identifier goes to a planner.
export async function recoverMerchantLookup(
  request: Request,
  tenant: AgenticChatTenant,
  text: string,
  brief: ReturnType<typeof shoppingBrief>,
  previous?: string,
  boundProductId?: string
) {
  // Keep the entire product phrase local. Resolve modifiers on either
  // side of an availability predicate using the same connector as cards.
  const subject = getPhoneLookupSubject(text);
  // Only the identifying noun phrase is consumed by a title match.
  // Keep all attached modifiers, including subsequent sentences, and
  // let a later correction take precedence over an earlier constraint.
  const remainder = subject ? text.slice(subject.end) : text;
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
  const selection = brief.models.length
    ? brief.options
    : fillMissingOptions(
        suffix,
        fillMissingOptions(
          brief.options,
          parsePhoneOptions(subject?.value ?? query)
        )
      );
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
  try {
    // The selected ID is only a hint. Re-read the active listing using
    // the server-resolved store and discard all client-supplied facts.
    const candidates = productId
      ? [
          await handleGetProductDetails(
            { productId },
            tenant,
            request.signal,
            'throw'
          ),
        ].filter((p) => p !== null)
      : (
          await handleSearchProducts(
            {
              query,
              ...(brief.budget ? { maxPrice: brief.budget.amount } : {}),
            },
            tenant,
            request.signal,
            'ranked-option-price'
          )
        ).products;
    const recommending = brief.action === 'recommend';
    const checkStock = brief.action === 'stock' || recommending;
    // Ranked results are candidates, never proof of the requested identity.
    const matched = reference
      ? candidates
      : candidates.filter(merchantConstraint(query));
    const available = await resolveMerchantOffers(
      matched,
      (item) => {
        const titleMatch =
          !reference &&
          !brief.models.length &&
          includesIdentity(item.name, query);
        const requirements = titleMatch ? suffix : selection;
        return {
          models: brief.models,
          limit: brief.budget,
          checkStock,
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
      request.signal
    );
    const comparable = available.toSorted(
      (a, b) => minimumPurchaseCost(a) - minimumPurchaseCost(b)
    );
    const products = recommending ? comparable.slice(0, 1) : available;
    const choice = products[0];
    const offerPrice =
      choice && products.length === 1 && hasVariantInventory(choice)
        ? new Intl.NumberFormat('en-NG', {
            style: 'currency',
            currency: tenant.currencyCode,
            minimumFractionDigits: 0,
            maximumFractionDigits: 2,
          }).format(choice.price)
        : undefined;
    const offerSummary = offerPrice
      ? `I found an in-stock option at ${offerPrice}. Open the listing to choose your options.`
      : undefined;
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
    const summary = offerSummary ?? recommendation;
    const collector = createChatPresentationEventCollector();
    if (recommending) collector.capture('getRecommendations', products);
    else collector.capture('searchProducts', { products });
    const events = collector.getEvents();
    if (products.length && !events.length)
      throw Error('Missing catalogue presentation');
    return renderCatalogResponse(request, tenant, {
      events,
      catalogChecked: true,
      text:
        !events.length && checkStock && matched.length && !brief.budget
          ? 'I couldn’t verify a matching item with enough available stock. Would you like to check an alternative?'
          : !events.length && brief.budget
            ? 'I couldn’t verify a matching item within your spending limit, including the minimum order. Would you like to try an alternative?'
            : summary
              ? summary
              : events.length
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
      return recoverMerchantLookup(
        request,
        tenant,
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
