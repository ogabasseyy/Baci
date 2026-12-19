import { CLEAR_SHOPPING_BUDGET } from '@/config/clear-shopping-budget-pattern';
import { CONTEXTUAL_ATTRIBUTE } from '@/config/contextual-product-attribute';
import { analyzeFastCatalogBudget } from './fast-catalog-budget';
import { hasNegatedBudget, isCatalogBoundary } from './fast-catalog-language';
import { isIndependentTopic } from './is-ogabassey-independent-topic';
import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';
import { resolvePhoneIntent } from './ogabassey-phone-intent';
import { requestsPhoneListingFacts } from './requests-phone-listing-facts';
import { startsFreshCatalogSearch } from './starts-fresh-catalog-search';

export interface CatalogBudgetLimit {
  amount: number;
  exclusive: boolean;
}

export type CatalogChatMessage = {
  role: 'user' | 'assistant' | 'system';
  content: string;
};

const BUDGET_OVERRIDE_CUE =
  /\b(?:ignore\s+(?:the\s+|my\s+)?budget|no\s+budget|any\s+price|higher\s+budget|over\s+(?:my\s+|the\s+)?budget|above\s+(?:my\s+|the\s+)?budget|(?:over|above)\s+(?:(?:₦|ngn\s*)(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:\s*(?:million|thousand|[km])\b)?|(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?\s*(?:million|thousand|[km]|naira|ngn)\b|\d{1,3}(?:,\d{3})+(?:\.\d+)?(?=\s|$|[.,!?])))/i;

const CONTINUATION_FOLLOW_UP_CUE =
  /\b(?:it|its|their|this|that|these|those|one|ones|same|still|instead|cheaper|less|more|better|over-ear|wireless|options?|another|what\s+about|how\s+about)\b/i;
const CONTEXTUAL_PRODUCT_ATTRIBUTE =
  /(?:\b(?:its|their)\s+(?:[\p{L}-]+\s+){0,2}|^\s*(?:(?:how|what|which|does|do|is|are|can)\b[^.!?]{0,80}\bthe\s+(?:(?:front|rear|main|selfie)\s+)?|which\s+(?:(?:one|phone|model)\s+)?has\s+(?:the\s+)?(?:better|best)\s+))(?:cameras?|speakers?|audio)\b(?!\s+(?:from|by)\b)/iu;
const COURTESY = /^(?:thanks|thank you|okay|ok|great|cool)[.!\s]*$/i;

function detectProductTopicGroup(text: string): string | undefined {
  if (
    /\b(?:smartphones?|phones?|iphones?|pixels?|galaxy\w*|redmi|tecno|infinix)\b/i.test(
      text
    )
  ) {
    return 'phone';
  }
  if (
    /\b(?:laptops?|macbooks?|notebooks?|thinkpad\w*|ultrabooks?)\b/i.test(text)
  ) {
    return 'laptop';
  }
  if (/\b(?:tablets?|ipads?)\b/i.test(text)) {
    return 'tablet';
  }
  if (/\bcameras?\b/i.test(text)) {
    return 'camera';
  }
  if (
    /\b(?:headphones?|headsets?|earbuds?|earphones?|airpods|speakers?|audio)\b/i.test(
      text
    )
  ) {
    return 'audio';
  }
  if (/\b(?:consoles?|ps4|ps5|playstation|xbox|nintendo)\b/i.test(text)) {
    return 'gaming';
  }
  if (/\b(?:smartwatches?|watches)\b/i.test(text)) {
    return 'watch';
  }
  if (/\b(?:televisions?|tvs?|monitors?)\b/i.test(text)) {
    return 'display';
  }
  if (
    /\b(?:chargers?|cables?|adapters?|cases?|power[\s-]*banks?)\b/i.test(text)
  ) {
    return 'accessory';
  }
  return matchOgabasseyPhoneModels(text).length ? 'phone' : undefined;
}

export function hasInvalidLatestBudget(
  messages: CatalogChatMessage[],
  currencyCode: string
): boolean {
  const latestUser = messages
    .filter((message) => message.role === 'user')
    .at(-1);
  if (!latestUser) return false;
  if (hasNegatedBudget(latestUser.content)) return true;
  const parsed = analyzeFastCatalogBudget(latestUser.content, currencyCode);
  return parsed.hasBudget
    ? parsed.invalid || !parsed.price
    : parsed.referencesPriorBudget &&
        !resolveConversationBudgetLimit(messages, currencyCode);
}

export function resolveConversationBudgetLimit(
  messages: CatalogChatMessage[],
  currencyCode: string,
  knownTopicGroup?: string,
  contextualReference = false
): CatalogBudgetLimit | undefined {
  const userMessages = messages.filter((message) => message.role === 'user');
  const latestUser = userMessages.at(-1);
  if (!latestUser || hasNegatedBudget(latestUser.content)) return undefined;

  const latestBudget = analyzeFastCatalogBudget(
    latestUser.content,
    currencyCode
  );
  if (latestBudget.hasBudget) {
    return !latestBudget.invalid && latestBudget.price
      ? latestBudget.price
      : undefined;
  }

  if (
    BUDGET_OVERRIDE_CUE.test(latestUser.content) ||
    CLEAR_SHOPPING_BUDGET.test(latestUser.content)
  ) {
    return undefined;
  }

  const referencesBudget =
    latestBudget.referencesPriorBudget || contextualReference;
  const detectedLatestGroup =
    contextualReference && !latestBudget.referencesPriorBudget
      ? undefined
      : detectProductTopicGroup(latestUser.content);
  if (
    !detectedLatestGroup &&
    latestBudget.referencesPriorBudget &&
    startsFreshCatalogSearch(latestBudget.searchText, {
      includeBareSubject: true,
    })
  )
    return undefined;
  const latestGroup = knownTopicGroup ?? detectedLatestGroup;
  const hasContinuationCue =
    CONTINUATION_FOLLOW_UP_CUE.test(latestUser.content) || referencesBudget;

  let activeGroup = latestGroup;
  let referenceComparison = latestBudget.priorBudgetComparison;
  for (let i = userMessages.length - 2; i >= 0; i -= 1) {
    const priorContent = userMessages[i].content;
    if (
      hasNegatedBudget(priorContent) ||
      ((knownTopicGroup || referencesBudget) &&
        isIndependentTopic(priorContent)) ||
      (referencesBudget && isCatalogBoundary(priorContent))
    )
      return undefined;
    const detectedGroup = detectProductTopicGroup(priorContent);
    const asksAboutCurrentProduct =
      (detectedGroup === 'camera' || detectedGroup === 'audio') &&
      (CONTEXTUAL_PRODUCT_ATTRIBUTE.test(priorContent) ||
        CONTEXTUAL_ATTRIBUTE.test(
          priorContent.trim().replace(/^(?:how|what)\s+about\s+/i, '')
        ));
    const priorGroup =
      asksAboutCurrentProduct && !requestsPhoneListingFacts(priorContent)
        ? activeGroup
        : detectedGroup;
    if (activeGroup && priorGroup && activeGroup !== priorGroup) {
      return undefined;
    }
    if (!activeGroup && priorGroup) {
      activeGroup = priorGroup;
    }
    const budget = analyzeFastCatalogBudget(priorContent, currencyCode);
    if (!budget.hasBudget) {
      if (
        BUDGET_OVERRIDE_CUE.test(priorContent) ||
        CLEAR_SHOPPING_BUDGET.test(priorContent)
      )
        return undefined;
      if (
        !priorGroup &&
        referencesBudget &&
        startsFreshCatalogSearch(priorContent)
      )
        return undefined;
      if (
        knownTopicGroup === 'phone' &&
        !priorGroup &&
        !COURTESY.test(priorContent.trim()) &&
        !resolvePhoneIntent(userMessages.slice(0, i + 1))?.targets.length
      )
        return undefined;
      referenceComparison ??= budget.priorBudgetComparison;
      continue;
    }
    if (budget.invalid || !budget.price) return undefined;

    if (hasContinuationCue || (latestGroup && latestGroup === priorGroup)) {
      return {
        ...budget.price,
        exclusive: budget.price.exclusive || referenceComparison === 'strict',
      };
    }

    return undefined;
  }

  return undefined;
}

// Catalogue rows and displayed cards carry the same minimum in different
// representations. A spending limit applies to the smallest payable order.
export function minimumPurchaseCost(item: {
  price?: unknown;
  minimum_order_quantity?: unknown;
  minimumOrderQuantity?: unknown;
}) {
  const quantity =
    item.minimum_order_quantity ?? item.minimumOrderQuantity ?? 1;
  return typeof item.price === 'number' &&
    typeof quantity === 'number' &&
    Number.isSafeInteger(quantity)
    ? item.price * Math.max(1, quantity)
    : Number.NaN;
}

export function isProductWithinBudget(
  price: unknown,
  budget: CatalogBudgetLimit | undefined
): boolean {
  if (!budget) return true;
  if (typeof price !== 'number' || !Number.isFinite(price)) return false;
  return budget.exclusive ? price < budget.amount : price <= budget.amount;
}

export function constrainSearchParamsWithBudget<
  T extends { maxPrice?: number; minPrice?: number },
>(params: T, budget: CatalogBudgetLimit | undefined): T {
  if (!budget) return params;
  const maxPrice =
    typeof params.maxPrice === 'number' && Number.isFinite(params.maxPrice)
      ? Math.min(params.maxPrice, budget.amount)
      : budget.amount;

  // Keep any caller/model minPrice intact instead of widening downward when
  // minPrice > maxPrice so contradictory ranges fail closed as empty results.
  return {
    ...params,
    maxPrice,
  };
}

export function filterToolResultByBudget(
  toolName: string,
  result: unknown,
  budget: CatalogBudgetLimit | undefined
): unknown {
  if (!budget || typeof result !== 'object' || result === null) {
    return result;
  }

  if (toolName === 'searchProducts') {
    const record = result as { products?: unknown; total?: unknown };
    if (!Array.isArray(record.products)) return result;
    const filteredProducts = record.products.filter((item) => {
      if (typeof item !== 'object' || item === null) return false;
      return isProductWithinBudget(minimumPurchaseCost(item), budget);
    });
    return {
      ...record,
      products: filteredProducts,
      total: filteredProducts.length,
    };
  }

  if (toolName === 'getProductDetails') {
    const record = result as { error?: unknown; price?: unknown };
    if (typeof record.error === 'string' && record.price === undefined) {
      return result;
    }
    if (!isProductWithinBudget(minimumPurchaseCost(record), budget)) {
      return null;
    }
  }

  return result;
}

export function filterSerializedSearchResultByBudget(
  rawJson: string,
  budget: CatalogBudgetLimit | undefined
): string {
  if (!budget) return rawJson;
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    const filtered = filterToolResultByBudget('searchProducts', parsed, budget);
    return JSON.stringify(filtered);
  } catch {
    return JSON.stringify({ products: [], total: 0 });
  }
}

export function filterSerializedDetailsResultByBudget(
  rawJson: string,
  budget: CatalogBudgetLimit | undefined
): string {
  if (!budget) return rawJson;
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    const filtered = filterToolResultByBudget(
      'getProductDetails',
      parsed,
      budget
    );
    if (filtered === null) {
      return JSON.stringify({ available: false });
    }
    return rawJson;
  } catch {
    return JSON.stringify({ available: false });
  }
}
