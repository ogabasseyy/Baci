import { requiresProductSelection } from '@baci/shared/lib';
import type { ChatProductResult } from '@/ai/chat-product-result';
import { minimumPurchaseCost } from '@/app/api/chat/catalog-budget-limit';
import { createChatPresentationEventCollector } from '@/app/api/chat/create-chat-presentation-event-collector';
import { resolveMerchantOffers } from '@/app/api/chat/merchant-offer';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { formatCurrency } from '@/lib/currency';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { discoveryChoices } from './discovery-choices';
import {
  type ListingFocus,
  listingOperands,
  merchantListingCandidates,
} from './merchant-listing-candidates';
import type { Advice } from './shopping-advice';
import { shoppingBrief } from './shopping-evidence';
import type { ShoppingReply } from './shopping-reply';

function explain(
  products: ChatProductResult[],
  currency: string,
  priority: Advice['priority'],
  quoteOnly: boolean
) {
  const money = (n: number) =>
    formatCurrency(
      n,
      'NG',
      { maximumFractionDigits: 2, minimumFractionDigits: 0 },
      currency
    );
  const quotes = products.map((item) => {
    const quantity = Math.max(1, item.minimum_order_quantity ?? 1);
    const prefix = requiresProductSelection(item)
      ? 'starts at'
      : 'is in stock at';
    const minimum = quantity > 1 ? ` for the minimum of ${quantity}` : '';
    return `${item.name} ${prefix} ${money(minimumPurchaseCost(item))}${minimum}.`;
  });
  if (products.length < 2) return { text: quotes.join(' ') };
  if (quoteOnly)
    return {
      text: `I haven’t picked one yet. ${quotes.join(' ')}`,
    };
  const [a, b] = products.map(minimumPurchaseCost);
  const index = a <= b ? 0 : 1;
  const gap = Math.abs(a - b);
  const choice = products[index].name;
  const priceOnly = priority && priority !== 'value';
  const difference = gap
    ? (priceOnly
        ? `On price alone, ${choice} saves `
        : `I’d pick ${choice} for value. It saves `) +
      money(gap) +
      ' on the minimum purchase.'
    : 'Both have the same minimum purchase cost.';
  const caveat = priceOnly
    ? ' I can verify prices and stock, but I can’t establish a ' +
      priority.replaceAll('_', ' ') +
      ' advantage from these listings.'
    : '';
  return {
    text: `${difference} ${quotes.join(' ')}${caveat}`,
    recommended: gap && !priceOnly ? index : undefined,
  };
}

// This connector uses the worker's operation and reference. It never
// canonicalizes a listing as a phone or accepts a model's price or stock.
export async function merchantListingDecision(input: {
  tenant: AgenticChatTenant;
  advice: Advice;
  text: string;
  prior?: ShoppingState;
  focus?: ListingFocus;
  focusIndex?: number;
  signal: AbortSignal;
}): Promise<ShoppingReply | undefined> {
  const { tenant, text, advice, prior, signal } = input;
  if (
    signal.aborted ||
    !['compare', 'recommend', 'stock', 'price', 'preference'].includes(
      advice.action
    )
  )
    return;
  const brief = shoppingBrief(text, tenant.currencyCode, advice, prior);
  const saved = prior?.catalogue;
  const family = brief.category ?? saved?.family;
  if (family !== 'laptops' && family !== 'tablets') return;
  // A category goal is a single search, even if the shopper described
  // several uses. A fresh comparison takes precedence over a stale focus.
  const categoryRequest =
    !!brief.category &&
    !brief.namedMerchandise &&
    (advice.action === 'recommend' ||
      (advice.action === 'preference' && !!brief.budget));
  if (advice.action === 'preference' && !categoryRequest) return;
  const pair =
    !categoryRequest &&
    (advice.action === 'compare' || advice.action === 'recommend')
      ? listingOperands(text, tenant.currencyCode)
      : undefined;
  const continuing =
    !pair &&
    saved?.family === family &&
    !categoryRequest &&
    (!brief.category || (advice.action !== 'compare' && !!advice.subject));
  if (
    !continuing &&
    !categoryRequest &&
    advice.action !== 'compare' &&
    advice.action !== 'recommend'
  )
    return;
  const clarify = (message: string): ShoppingReply => ({
    state: prior,
    reply: { text: message, events: [] },
  });
  // Leave unresolved amounts with the existing merchant receipt flow.
  if (brief.requiresBudgetClarification && !brief.offerLimit) return;
  if (
    (advice.action === 'stock' || advice.action === 'price') &&
    !advice.subject &&
    input.focusIndex === undefined
  )
    return;
  if (
    brief.requiresOptionClarification ||
    brief.selections?.length ||
    brief.targetBudgets?.length
  )
    return clarify('Which exact model and configuration should I check first?');
  const limit =
    brief.budget ??
    brief.offerLimit ??
    (continuing && !brief.withdrawal ? prior?.budget : null) ??
    null;
  if (limit && limit.currency !== tenant.currencyCode)
    return clarify(`What is your budget in ${tenant.currencyCode}?`);
  const set = await merchantListingCandidates({
    pair,
    tenant,
    advice,
    signal,
    family,
    limit,
    saved: continuing ? saved : undefined,
    focus: input.focus,
    focusIndex: input.focusIndex,
    categoryRequest,
  });
  if (!set || (advice.action === 'compare' && set.products.length !== 2)) {
    if (!continuing && advice.action === 'recommend') return;
    return clarify(
      continuing
        ? 'I can’t verify those saved listings. Please select the items again.'
        : 'Which two listings should I compare? Please use the product names shown in the store.'
    );
  }
  const offers = await resolveMerchantOffers(
    set.products,
    (item) => {
      const operand = set.operands?.find((row) => row.item.id === item.id);
      const selection = operand?.selection ?? brief.options;
      return {
        limit: limit ?? undefined,
        variantId: set.slots?.find((slot) => slot.productId === item.id)
          ?.variantId,
        checkStock: true,
        wifiOnly: operand ? operand.wifiOnly : brief.wifiOnly,
        selection:
          selection.colors.length ||
          selection.storage.length ||
          selection.conditions.length
            ? selection
            : undefined,
      };
    },
    signal
  );
  if (!offers.length || (set.pinned && offers.length !== set.products.length)) {
    return clarify(
      'I couldn’t confirm availability for the requested selection within your requirements. Would you like me to check alternatives?'
    );
  }
  const chosen = set.pinned
    ? offers
    : offers
        .sort((a, b) => minimumPurchaseCost(a) - minimumPurchaseCost(b))
        .slice(0, 2);
  const out = createChatPresentationEventCollector();
  out.capture('getRecommendations', chosen);
  const events = out.getEvents();
  if (events.flatMap((e) => e.products).length !== chosen.length)
    return clarify('I couldn’t verify the listing details. Please try again.');
  const { text: answer, recommended } = explain(
    chosen,
    tenant.currencyCode,
    advice.priority,
    continuing &&
      advice.subject === 'recommendation' &&
      saved?.recommended === undefined &&
      (advice.action === 'price' || advice.action === 'stock')
  );
  const reply = { events, text: answer, catalogChecked: true };
  const state = discoveryChoices(reply, {
    budget: limit,
    journey: prior?.journey,
  });
  if (!state?.catalogue)
    return clarify('Please open the store listing to confirm these details.');
  if (saved && set.indices) {
    const slots = [...saved.slots];
    for (const [position, index] of set.indices.entries()) {
      const quoted = state.catalogue.slots[position];
      if (
        index === undefined ||
        !quoted ||
        slots[index]?.productId !== quoted.productId
      )
        return clarify(
          'Please select the listing again so I can confirm its configuration.'
        );
      slots[index] = quoted;
    }
    // A comparison replaces its entire decision, including a tie or
    // insufficient evidence. A single price check only updates that slot.
    state.catalogue =
      chosen.length > 1 ? { family: saved.family, slots } : { ...saved, slots };
  }
  if (recommended !== undefined) state.catalogue.recommended = recommended;
  return { reply, state };
}
