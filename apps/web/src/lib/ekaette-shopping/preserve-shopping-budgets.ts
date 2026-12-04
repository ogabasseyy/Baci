import { analyzeFastCatalogBudget } from '@/app/api/chat/fast-catalog-budget';
import { normalizeCatalogModelPunctuation } from '@/app/api/chat/fast-catalog-language';
import { getOgabasseyComparisonBudgets } from '@/app/api/chat/get-ogabassey-comparison-budgets';
import { getOgabasseyComparisonClause } from '@/app/api/chat/get-ogabassey-comparison-clause';
import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';

const REFERENCED_CEILING =
  /\b(first|second|former|latter)(?:\s+(?:one|phone|option|model))?(?:\s*[,;:]\s*|\s+)(?:(?:keep|cap|limit)\s+(?:it\s+)?|(?:must|should|needs to|has to)\s+(?:be|cost|stay)\s+)?(?=under\b|below\b|within\b|up to\b|less than\b|at most\b|no more than\b)/gi;
const EXPLICIT_TARGET_SCOPE =
  /\b(?:for|on|keep|cap|limit)\s+(?:the\s+)?(first|second|former|latter)\b/gi;
const NAMED_CEILING =
  /^\s+(?:(?:must|should|needs to|has to)\s+(?:be|cost|stay)\s+)?(?:under|below|within|up to|less than|at most|no more than)\b/i;
const CLEAR_BUDGET =
  /\b(?:no budget(?: limit)?|(?:ignore|forget|remove|drop) (?:the |my )?(?:budget|price limit)|any price is fine)\b/i;

export function referencesPreviousComparison(text: string) {
  return /\b(?:compare (?:them|both)|which of (?:them|(?:the )?two|both))\b/i.test(
    text
  );
}

function referenceIndex(label: string) {
  return /^(?:first|former)$/i.test(label) ? 0 : 1;
}

export function preserveShoppingBudgets(
  plan: ShoppingPlan,
  text: string,
  currency: string,
  explicitBudget?: { amount: number; exclusive: boolean },
  prior?: ShoppingState
) {
  if (!explicitBudget) {
    const clear = CLEAR_BUDGET.test(text);
    return {
      ...plan,
      budget:
        !clear && prior?.budget?.currency === currency ? prior.budget : null,
      targets: plan.targets.map((target) => ({
        ...target,
        budget: clear ? null : undefined,
      })),
    };
  }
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
  if (
    named.length === 1 &&
    prior?.targets.length === 2 &&
    plan.targets.length === 2 &&
    referencesPreviousComparison(normalized) &&
    NAMED_CEILING.test(normalized.slice(named[0].end))
  ) {
    const targets = plan.targets.map((target) => ({
      ...target,
      budget:
        matchOgabasseyPhoneModels(target.model)[0]?.model === named[0].model
          ? { ...explicitBudget, currency }
          : undefined,
    }));
    if (targets.filter(({ budget }) => budget).length === 1)
      return { ...plan, budget: prior.budget, targets };
  }
  if (!scoped && named.length < 2 && plan.targets.length === 2) {
    const references = [...normalized.matchAll(REFERENCED_CEILING)];
    const limits = new Map<number, NonNullable<ShoppingPlan['budget']>>();
    for (const [index, reference] of references.entries()) {
      const number = referenceIndex(reference[1]);
      const clause = normalized.slice(
        reference.index,
        references[index + 1]?.index
      );
      const price = analyzeFastCatalogBudget(clause, currency).price;
      if (price) limits.set(number, { ...price, currency });
    }
    for (const match of normalized.matchAll(EXPLICIT_TARGET_SCOPE)) {
      const index = referenceIndex(match[1]);
      const budget = plan.targets.find(
        ({ reference }) => reference === index
      )?.budget;
      if (
        !limits.has(index) &&
        budget?.currency === currency &&
        budget.amount === explicitBudget.amount &&
        budget.exclusive === explicitBudget.exclusive
      )
        limits.set(index, budget);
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
