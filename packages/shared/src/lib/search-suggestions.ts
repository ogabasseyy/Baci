import { formatMoney } from '../money';
import {
  formatProductConditionDisplayLabel,
  normalizeCanonicalProductCondition,
  type ProductConditionLabelPreset,
} from './product-condition';
import { buildProductSearchQuery } from './product-search';
import type { SearchAssistanceProposal } from './shopping-assistance';

export interface SearchSuggestionProduct {
  price: number;
  condition?: string | null;
}
export interface SearchSuggestion {
  label: string;
  proposal: SearchAssistanceProposal;
}
export interface CatalogSearchSuggestionOptions {
  /** Null withholds budget suggestions until the storefront currency is known. */
  currency?: string | null;
  /** When supplied, suggest only filters that narrow the current selection. */
  activeFilters?: SearchAssistanceProposal['filters'];
  /** Display preset for condition labels (`'standard'` by default). */
  conditionPreset?: ProductConditionLabelPreset;
}

function roundBudgetToMagnitude(value: number): number {
  const step = 10 ** Math.floor(Math.log10(value));
  return Math.ceil(value / step) * step;
}

function formatBudgetAmount(value: number, currency: string): string {
  try {
    return formatMoney(value, currency, {
      minimumFractionDigits: 0,
    });
  } catch {
    return `${currency} ${value.toLocaleString('en')}`;
  }
}

/** Suggest only refinements observed in the current query's loaded catalog rows. */
export function buildCatalogSearchSuggestions(
  query: string,
  resultQuery: string,
  products: readonly SearchSuggestionProduct[],
  options?: CatalogSearchSuggestionOptions
): SearchSuggestion[] {
  const term = query.trim();
  const normalized = buildProductSearchQuery(term).normalized;
  if (
    term.length < 2 ||
    term.length > 120 ||
    !normalized ||
    normalized !== buildProductSearchQuery(resultQuery).normalized
  )
    return [];
  const suggestions: SearchSuggestion[] = [];
  const active = options?.activeFilters;
  for (const condition of ['used', 'new', 'open_box'] as const) {
    // The RPC returns raw matched conditions including catalog aliases
    // (uk_used, refurbished); canonicalize before comparing so aliased
    // rows still surface their Used / Open-box suggestion.
    if (active?.condition) break;
    const matchesCondition = (product: SearchSuggestionProduct) =>
      normalizeCanonicalProductCondition(product.condition) === condition;
    if (
      !products.some(matchesCondition) ||
      (active && products.every(matchesCondition))
    ) {
      continue;
    }
    const prefix =
      options?.conditionPreset === 'nigerian_electronics'
        ? (formatProductConditionDisplayLabel(
            condition,
            'nigerian_electronics'
          ) ?? 'New')
        : condition === 'open_box'
          ? 'Open-box'
          : condition === 'used'
            ? 'Used'
            : 'New';
    suggestions.push({
      label: `${prefix} ${term}`,
      proposal: {
        query: term,
        explanation: 'Refine by condition.',
        filters: { condition },
      },
    });
  }
  const prices = products
    .map((product) => product.price)
    .filter((price) => Number.isFinite(price) && price > 0)
    .sort((a, b) => a - b);
  if (
    options?.currency !== null &&
    prices.length > 1 &&
    prices[0] < prices[prices.length - 1]
  ) {
    const currency = options?.currency?.trim() || 'NGN';
    const median = prices[Math.floor((prices.length - 1) / 2)];
    // Fixed ₦100k steps only fit naira-scale catalogs; other currencies
    // round the median up to its own order of magnitude instead.
    const budget =
      currency === 'NGN'
        ? Math.ceil(median / 100000) * 100000
        : roundBudgetToMagnitude(median);
    if (
      budget < prices[prices.length - 1] &&
      (active?.maxPrice === undefined || budget < active.maxPrice) &&
      (active?.minPrice === undefined || budget >= active.minPrice)
    ) {
      suggestions.push({
        label: active
          ? `Up to ${formatBudgetAmount(budget, currency)}`
          : `${term} up to ${formatBudgetAmount(budget, currency)}`,
        proposal: {
          query: term,
          explanation: 'Refine by your budget.',
          filters: { maxPrice: budget },
        },
      });
    }
  }
  return suggestions.slice(0, 4);
}
