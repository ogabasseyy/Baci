import { analyzeFastCatalogBudget } from '@/app/api/chat/fast-catalog-budget';
import { getOgabasseyPhoneSpecTopic } from '@/app/api/chat/get-ogabassey-phone-spec-topic';
import { hasInheritedPhoneSelectionConstraint } from '@/app/api/chat/has-inherited-phone-selection-constraint';
import { hasUnsupportedPhoneSelection } from '@/app/api/chat/has-unsupported-phone-selection';
import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { compileResolvedAction } from './compile-resolved-action';
import { referencesPreviousComparison } from './references-previous-comparison';
import { resolvePhoneRequirementClauses } from './resolve-phone-requirement-clauses';
import { verifiesFamilySuffix } from './verifies-family-suffix';
export function compileShoppingIntent(
  plan: ShoppingPlan,
  currency: string,
  prior?: ShoppingState,
  message = '',
  inheritedRequests: readonly string[] = [],
  transcriptBudget?: { amount: number; exclusive: boolean }
) {
  if (
    plan.intent === 'other' ||
    (plan.budget && plan.budget.currency !== currency) ||
    plan.targets.some(({ budget }) => budget && budget.currency !== currency)
  )
    return null;
  const matchesByTarget = plan.targets.map(({ model }) =>
    matchOgabasseyPhoneModels(model)
  );
  const models = plan.targets.map(
    ({ model }, index) => matchesByTarget[index][0]?.model ?? model
  );
  const latest =
    plan.intent === 'recommend' || plan.intent === 'compare'
      ? (verifiesFamilySuffix(models, message, plan.targets[1]?.colors) ??
        message)
      : message;
  const clauses = resolvePhoneRequirementClauses(latest, models);
  const named = matchOgabasseyPhoneModels(latest);
  const retainsComparison = referencesPreviousComparison(latest);
  const selected = plan.targets.map((item, index) => {
    const matches = matchesByTarget[index];
    const matched = matches[0];
    if (
      matches.length !== 1 ||
      !matched ||
      matched.start !== 0 ||
      matched.end !== item.model.length
    )
      return null;
    const matchingPrior = prior?.targets.filter(
      ({ model }) => model === matched.model
    );
    const referenced =
      item.reference === undefined ? undefined : prior?.targets[item.reference];
    const previous =
      referenced?.model === matched.model
        ? referenced
        : matchingPrior?.length === 1
          ? matchingPrior[0]
          : undefined;
    const budget = item.budget === undefined ? previous?.budget : item.budget;
    const clause = clauses[index];
    const comparison = budget
      ? analyzeFastCatalogBudget(clause, currency).priorBudgetComparison
      : undefined;
    // A comparison can have two ceilings, even equal amounts with different
    // comparators. Only legacy states need a matching transcript fallback.
    const originalBudgetExclusive =
      item.budget !== undefined
        ? item.budget?.exclusive
        : (previous?.originalBudgetExclusive ??
          (comparison === 'strict' ? budget?.exclusive : undefined));
    const restoredExclusive =
      comparison === 'original' && item.budget === undefined
        ? (originalBudgetExclusive ??
          (transcriptBudget?.amount === budget?.amount
            ? transcriptBudget?.exclusive
            : undefined))
        : undefined;
    const retainsRequirement =
      retainsComparison || !named.some(({ model }) => model === matched.model);
    const unverifiedRequirements =
      plan.unverifiedRequirements === true ||
      item.unverifiedRequirements === true ||
      hasUnsupportedPhoneSelection(
        clause,
        getOgabasseyPhoneSpecTopic(clause) ?? undefined
      ) ||
      (retainsRequirement && previous?.unverifiedRequirements) ||
      hasInheritedPhoneSelectionConstraint(
        latest,
        inheritedRequests,
        matched.model,
        index
      );
    return {
      model: matched.model,
      storage: Array.from(new Set(item.storage)),
      colors: Array.from(
        new Set(item.colors.map((color) => color.replace('grey', 'gray')))
      ),
      conditions: Array.from(new Set(item.conditions)),
      ...(unverifiedRequirements
        ? { unverifiedRequirements: true as const }
        : {}),
      ...(budget?.currency === currency
        ? {
            originalBudgetExclusive,
            budget: {
              ...budget,
              exclusive:
                restoredExclusive ??
                (budget.exclusive || comparison === 'strict'),
            },
          }
        : {}),
    };
  });
  const targets = selected.filter((item) => item !== null);
  if (targets.length !== selected.length) return null;
  return compileResolvedAction(
    { plan, query: targets, saved: targets },
    prior,
    latest,
    'legacy'
  );
}
