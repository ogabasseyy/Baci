import {
  normalizeCanonicalProductCondition,
  requiresProductSelection,
} from '@baci/shared/lib';
import type { ChatProductResult } from '@/ai/chat-product-result';
import { catalogPhoneTitle } from './catalog-phone-title';
import { hasAccessorySignal } from './fast-catalog-language';
import {
  type CatalogBudgetLimit,
  isProductWithinBudget,
  minimumPurchaseCost,
} from './ogabassey-catalog-agent-budget';
import { parsePhoneOptions } from './ogabassey-phone-options';

// Apply exactly the same catalogue facts to direct merchant recovery,
// tool results and product cards. Never turn a parent into a verified SKU.
export function eligibleListing(options: {
  limit?: CatalogBudgetLimit;
  minPrice?: number;
  models?: string[];
  selection?: { storage: number[]; colors: string[]; conditions: string[] };
}) {
  const selected = options.selection;
  const models = options.models ?? [];
  return (item: ChatProductResult) => {
    if (options.minPrice !== undefined && item.price < options.minPrice)
      return false;
    if (!isProductWithinBudget(minimumPurchaseCost(item), options.limit))
      return false;
    if (models.length) {
      const phone = catalogPhoneTitle(item.name);
      const category = item.category?.trim().toLowerCase() ?? '';
      if (
        !phone ||
        !models.includes(phone.model) ||
        category === 'accessories' ||
        hasAccessorySignal(category)
      )
        return false;
    }
    if (!selected) return true;
    if (requiresProductSelection(item)) return false;
    const facts = parsePhoneOptions(item.name);
    return (
      (!selected.colors.length ||
        selected.colors.some((color) => facts.colors.includes(color))) &&
      (!selected.storage.length ||
        selected.storage.some((gb) => facts.storage.includes(gb))) &&
      (!selected.conditions.length ||
        (!!item.condition &&
          selected.conditions.includes(
            normalizeCanonicalProductCondition(item.condition)
          )))
    );
  };
}
