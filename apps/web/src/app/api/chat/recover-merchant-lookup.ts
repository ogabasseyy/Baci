import { requiresProductSelection } from '@baci/shared/lib';
import { z } from 'zod';
import { hasVariantInventory } from '@/ai/chat-catalog-inventory';
import {
  handleGetProductDetails,
  handleSearchProducts,
} from '@/ai/chat-tool-handlers';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import type { shoppingBrief } from '@/lib/ekaette-shopping/shopping-evidence';
import { catalogSearchCeiling } from './catalog-budget-limit';
import { createChatPresentationEventCollector } from './create-chat-presentation-event-collector';
import { merchantSearchTerms } from './fast-catalog-intent';
import { renderCatalogResponse } from './fast-catalog-response';
import { fillMissingOptions } from './fill-ogabassey-phone-options';
import { getPhoneLookupSubject } from './get-phone-lookup-subject';
import {
  availabilityRemainder,
  merchantChoiceOperand,
} from './get-phone-option-attachment';
import {
  merchantConstraint,
  merchantOptions,
  merchantRefinements,
  parentSearchTerms,
} from './merchant-constraint';
import { resolveMerchantOffers } from './merchant-offer';
import { minimumPurchaseCost } from './ogabassey-catalog-agent-budget';
import { readOgabasseyChatCardContext } from './read-ogabassey-chat-card-context';
import { readPhoneOrdinals } from './read-phone-ordinals';

export function lookupIdentity(
  text: string,
  currency: string,
  previous?: string
) {
  const query = merchantSearchTerms(text, currency);
  const operand = merchantChoiceOperand(query);
  const reference = operand?.reference;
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
  const requested =
    selected && 'variantId' in selected ? selected.variantId : undefined;
  const variantId = z.guid().safeParse(requested).data;
  const productId =
    requested != null && !variantId
      ? undefined
      : z.guid().safeParse(selected?.id).data;
  return {
    query,
    reference,
    productId,
    variantId,
    refinements: operand?.refinements,
  };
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
export async function recoverMerchantLookup(
  request: Request,
  signal: AbortSignal,
  tenant: AgenticChatTenant,
  text: string,
  brief: ReturnType<typeof shoppingBrief>,
  previous?: string,
  bound?: { productId?: string; variantId?: string }
) {
  // Keep the entire product phrase local. Resolve modifiers on either
  // side of an availability predicate using the same connector as cards.
  const subject = getPhoneLookupSubject(text);
  const limit = brief.budget ?? brief.offerLimit;
  // The lookup parser owns its whole request. Only unconsumed refinements
  // can impose additional requirements on the same catalogue offer.
  const tail = subject ? text.slice(subject.requestEnd) : text;
  const remainder =
    subject?.kind === 'availability' ? availabilityRemainder(tail) : tail;
  const {
    query,
    reference,
    productId: displayed,
    variantId: selectedVariant,
    refinements,
  } = lookupIdentity(text, tenant.currencyCode, previous);
  const { options: suffix, matchesAttributes } = merchantRefinements(
    [refinements, remainder].filter(Boolean).join(' '),
    tenant.currencyCode,
    !!subject || !!reference
  );
  if (reference === 'group')
    return renderCatalogResponse(request, tenant, {
      events: [],
      text: 'Which item should I check first? I can verify one listing at a time.',
    });
  const productId = bound?.productId ?? displayed;
  const variantId = bound?.variantId ?? selectedVariant;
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
  const search = async (operand: string) =>
    (
      await handleSearchProducts(
        {
          query: operand,
          ...(limit ? { maxPrice: catalogSearchCeiling(limit) } : {}),
        },
        tenant,
        signal,
        'ranked-option-price'
      )
    ).products;
  const candidates = productId
    ? [
        await handleGetProductDetails({ productId }, tenant, signal, 'throw'),
      ].filter((p) => p !== null)
    : await search(query);
  const recommending = brief.action === 'recommend';
  const checkStock = brief.action === 'stock' || recommending;
  // Ranked results are candidates, never proof of the requested identity.
  const identifies = merchantConstraint(query);
  const match = (rows: typeof candidates) =>
    reference
      ? rows
      : rows.filter((item) => hasVariantInventory(item) || identifies(item));
  const verify = (matched: typeof candidates) =>
    resolveMerchantOffers(
      matched,
      (item) => {
        const base = brief.models.length
          ? brief.options
          : fillMissingOptions(
              brief.options,
              merchantOptions(subject?.value ?? query, item)
            );
        const requirements = fillMissingOptions(suffix, base);
        return {
          models: brief.models,
          variantId,
          limit,
          checkStock,
          matchesAttributes:
            !reference && hasVariantInventory(item)
              ? (attrs) =>
                  identifies(item, attrs) &&
                  (matchesAttributes?.(attrs) ?? true)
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
  const matched = match(candidates);
  let available = await verify(matched);
  // Only widen discovery after a miss. Never broaden a saved listing,
  // accept a different attribute or repeat the same inventory read.
  if (!productId && !available.length && !signal.aborted) {
    const seen = new Set(candidates.map((item) => item.id));
    const other = (
      await Promise.all(parentSearchTerms(query).map(search))
    ).flat();
    const fresh = match(
      other.filter((item) => {
        if (seen.has(item.id)) return false;
        seen.add(item.id);
        return true;
      })
    );
    if (fresh.length) {
      matched.push(...fresh);
      available = await verify(fresh);
    }
  }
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
    searchBudget: limit,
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
