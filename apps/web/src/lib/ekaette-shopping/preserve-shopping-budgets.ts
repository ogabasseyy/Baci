import { normalizeCatalogModelPunctuation } from '@/app/api/chat/fast-catalog-language';
import { getOgabasseyComparisonBudgets } from '@/app/api/chat/get-ogabassey-comparison-budgets';
import { getOgabasseyComparisonClause } from '@/app/api/chat/get-ogabassey-comparison-clause';
import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';

const REFERENCED_CEILING =
  /\b(first|second|former|latter)(?:\s+(?:one|phone|option|model))?\s+(?:(?:must|should|needs to|has to)\s+(?:be|cost|stay)\s+)?(?=under\b|below\b|within\b|up to\b|less than\b|at most\b|no more than\b)/gi;

export function preserveShoppingBudgets(
  plan: ShoppingPlan,
  text: string,
  currency: string,
  explicitBudget?: { amount: number; exclusive: boolean },
  prior?: ShoppingState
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
  if (!scoped && named.length < 2 && plan.targets.length === 2) {
    const references = [...normalized.matchAll(REFERENCED_CEILING)];
    const limits = new Map<number, NonNullable<ShoppingPlan['budget']>>();
    for (const [index, reference] of references.entries()) {
      const number = /^(?:first|former)$/i.test(reference[1]) ? 0 : 1;
      const clause = normalized.slice(
        reference.index,
        references[index + 1]?.index
      );
      const price = analyzeFastCatalogBudget(clause, currency).price;
      if (price) limits.set(number, { ...price, currency });
    }
    if (
      limits.size &&
      plan.targets.some(
        ({ reference }) => reference !== undefined && limits.has(reference)
      )
    ) {
      return {
        ...plan,
        budget: prior?.budget?.currency === currency ? prior.budget : null,
        targets: plan.targets.map((target) => ({
          ...target,
          budget:
            target.reference === undefined
              ? undefined
              : limits.get(target.reference),
        })),
      };
    }
  }
  return {
    ...plan,
    budget: scoped ? null : { ...explicitBudget, currency },
    targets: plan.targets.map((target, index) => {
      const price = scoped?.[index];
      return { ...target, budget: price ? { ...price, currency } : null };
    }),
  };
}

import { analyzeFastCatalogBudget } from '@/app/api/chat/fast-catalog-budget';
