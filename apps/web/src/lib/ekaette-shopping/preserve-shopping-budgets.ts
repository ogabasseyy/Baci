import { normalizeCatalogModelPunctuation } from '@/app/api/chat/fast-catalog-language';
import { getOgabasseyComparisonBudgets } from '@/app/api/chat/get-ogabassey-comparison-budgets';
import { getOgabasseyComparisonClause } from '@/app/api/chat/get-ogabassey-comparison-clause';
import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';

export function preserveShoppingBudgets(
  plan: ShoppingPlan,
  text: string,
  currency: string,
  explicitBudget?: { amount: number; exclusive: boolean }
) {
  if (!explicitBudget) return plan;
  const normalized = normalizeCatalogModelPunctuation(text);
  const named = matchOgabasseyPhoneModels(normalized);
  const scoped =
    named.length === 2
      ? getOgabasseyComparisonBudgets(
          [0, 1].map((index) =>
            getOgabasseyComparisonClause(normalized, named, index)
          ),
          named[0].end,
          currency
        )
      : undefined;
  if (scoped === null) return null;
  return {
    ...plan,
    budget: scoped ? null : { ...explicitBudget, currency },
    targets: plan.targets.map((target, index) => {
      const price = scoped?.[index];
      return { ...target, budget: price ? { ...price, currency } : null };
    }),
  };
}
