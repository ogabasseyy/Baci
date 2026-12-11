import { analyzeFastCatalogBudget } from '@/app/api/chat/fast-catalog-budget';
import { hasUnsupportedPhoneSelection } from '@/app/api/chat/has-unsupported-phone-selection';
import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';
import { parsePhoneOptions } from '@/app/api/chat/ogabassey-phone-options';
import { parseRequestedPhoneOptions } from '@/app/api/chat/parse-requested-phone-options';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { readShoppingAmounts } from './read-shopping-amounts';
import { stripShoppingBudgetRemoval } from './strip-shopping-budget-removal';

export function conflictsWithSelection(
  latest: string,
  currency: string,
  target: ShoppingState['targets'][number]
) {
  const amount = analyzeFastCatalogBudget(latest, currency);
  const options = parsePhoneOptions(latest);
  return Boolean(
    amount.invalid ||
      amount.unsupportedCurrency ||
      amount.ambiguousCurrency ||
      amount.price ||
      readShoppingAmounts(latest, currency).size ||
      stripShoppingBudgetRemoval(latest) !== latest ||
      hasUnsupportedPhoneSelection(latest) ||
      matchOgabasseyPhoneModels(latest).some(
        ({ model }) => model !== target.model
      ) ||
      options.cleared?.length ||
      parseRequestedPhoneOptions(latest).colors.some(
        (value) => !target.colors.includes(value)
      ) ||
      options.storage.some((value) => !target.storage.includes(value)) ||
      options.conditions.some(
        (value) => !target.conditions.some((condition) => condition === value)
      )
  );
}
