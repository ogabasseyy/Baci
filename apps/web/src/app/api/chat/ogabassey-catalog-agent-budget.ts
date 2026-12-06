import { CLEAR_SHOPPING_BUDGET } from '@/config/clear-shopping-budget-pattern';
import { analyzeFastCatalogBudget } from './fast-catalog-budget';
import { parseCatalogContinuation } from './fast-catalog-continuation';
import { isCatalogBoundary } from './fast-catalog-language';
import { isIndependentTopic } from './is-ogabassey-independent-topic';
import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';
import { resolvePhoneIntent } from './ogabassey-phone-intent';
import { requestsPhoneListingFacts } from './requests-phone-listing-facts';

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
const CONTEXTUAL_CAMERA_QUESTION =
  /\b(?:its|their)\s+(?:[\p{L}-]+\s+){0,2}cameras?\b|^\s*(?:(?:how|what|which|does|is|can)\b[^.!?]{0,80}\bthe\s+(?:(?:front|rear|main|selfie)\s+)?|which\s+(?:(?:one|phone|model)\s+)?has\s+(?:the\s+)?(?:better|best)\s+)cameras?\b(?!\s+(?:from|by)\b)/iu;
const COURTESY = /^(?:thanks|thank you|okay|ok|great|cool)[.!\s]*$/i;
const CATALOG_SEARCH_SUBJECT =
  /^\s*(?:please\s+)?(?:show(?:\s+me)?|find(?:\s+me)?|suggest|recommend|do\s+you\s+(?:(?:currently|still)\s+)?(?:have|carry|stock|sell)|(?:can|could)\s+i\s+(?:get|buy)|i\s+(?:need|want)|(?:i(?:'m|\s+am)\s+)?looking\s+for)\s+(.+)/i;
const CATALOG_QUESTION_SUBJECT =
  /^\s*(?:what|which)\s+(.{1,96}?)\s+(?:can|could)\s+(?:i|we)\s+(?:get|buy)\b/i;
const EXISTING_SELECTION =
  /^(?:it|them|both|either|else)\b|^(?:ones?|models?|options?|this|that|these|those)(?:\s+(?:ones?|models?|options?))?(?=\s*(?:[.!?,]|$)|\s+(?:in|with)\b)|^(?:the\s+)?(?:first|second|other|more)\s+(?:ones?|models?|options?)\b/i;

function startsFreshCatalogSearch(text: string) {
  const subject =
    CATALOG_SEARCH_SUBJECT.exec(text)?.[1] ??
    CATALOG_QUESTION_SUBJECT.exec(text)?.[1];
  if (!subject || EXISTING_SELECTION.test(subject)) return false;
  const continuation = parseCatalogContinuation(text);
  return !continuation || continuation.requiresFreshSearch === true;
}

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
  return undefined;
}

export function hasInvalidLatestBudget(
  messages: CatalogChatMessage[],
  currencyCode: string
): boolean {
  const latestUser = messages
    .filter((message) => message.role === 'user')
    .at(-1);
  if (!latestUser) return false;
  const parsed = analyzeFastCatalogBudget(latestUser.content, currencyCode);
  return parsed.hasBudget
    ? parsed.invalid || !parsed.price
    : parsed.referencesPriorBudget &&
        !resolveConversationBudgetLimit(messages, currencyCode);
}

export function resolveConversationBudgetLimit(
  messages: CatalogChatMessage[],
  currencyCode: string,
  knownTopicGroup?: string
): CatalogBudgetLimit | undefined {
  const userMessages = messages.filter((message) => message.role === 'user');
  const latestUser = userMessages.at(-1);
  if (!latestUser) return undefined;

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

  const detectedLatestGroup = detectProductTopicGroup(latestUser.content);
  if (
    !detectedLatestGroup &&
    latestBudget.referencesPriorBudget &&
    startsFreshCatalogSearch(latestBudget.searchText)
  )
    return undefined;
  const latestGroup = knownTopicGroup ?? detectedLatestGroup;
  const hasContinuationCue =
    CONTINUATION_FOLLOW_UP_CUE.test(latestUser.content) ||
    latestBudget.referencesPriorBudget;

  let activeGroup = latestGroup;
  for (let i = userMessages.length - 2; i >= 0; i -= 1) {
    const priorContent = userMessages[i].content;
    if (
      ((knownTopicGroup || latestBudget.referencesPriorBudget) &&
        isIndependentTopic(priorContent)) ||
      (latestBudget.referencesPriorBudget && isCatalogBoundary(priorContent))
    )
      return undefined;
    const detectedGroup =
      detectProductTopicGroup(priorContent) ??
      (knownTopicGroup === 'phone' &&
      matchOgabasseyPhoneModels(priorContent).length
        ? 'phone'
        : undefined);
    const priorGroup =
      detectedGroup === 'camera' &&
      !requestsPhoneListingFacts(priorContent) &&
      CONTEXTUAL_CAMERA_QUESTION.test(priorContent)
        ? activeGroup
        : detectedGroup;
    if (activeGroup && priorGroup && activeGroup !== priorGroup) {
      return undefined;
    }
    if (!activeGroup && priorGroup) {
      activeGroup = priorGroup;
    }
    if (
      BUDGET_OVERRIDE_CUE.test(priorContent) ||
      CLEAR_SHOPPING_BUDGET.test(priorContent)
    ) {
      const overrideTurnBudget = analyzeFastCatalogBudget(
        priorContent,
        currencyCode
      );
      if (!overrideTurnBudget.hasBudget) return undefined;
      if (overrideTurnBudget.invalid || !overrideTurnBudget.price) {
        return undefined;
      }
      return hasContinuationCue || (latestGroup && latestGroup === priorGroup)
        ? overrideTurnBudget.price
        : undefined;
    }

    const budget = analyzeFastCatalogBudget(priorContent, currencyCode);
    if (!budget.hasBudget) {
      if (
        !priorGroup &&
        latestBudget.referencesPriorBudget &&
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
      continue;
    }
    if (budget.invalid || !budget.price) return undefined;

    if (hasContinuationCue || (latestGroup && latestGroup === priorGroup)) {
      return budget.price;
    }

    return undefined;
  }

  return undefined;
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
      return isProductWithinBudget((item as { price?: unknown }).price, budget);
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
    if (!isProductWithinBudget(record.price, budget)) {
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
