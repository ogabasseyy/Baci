import { analyzeFastCatalogBudget } from '@/app/api/chat/fast-catalog-budget';
import { getOgabasseyPhoneSpecTopic } from '@/app/api/chat/get-ogabassey-phone-spec-topic';
import { hasInheritedPhoneSelectionConstraint } from '@/app/api/chat/has-inherited-phone-selection-constraint';
import { hasUnsupportedPhoneSelection } from '@/app/api/chat/has-unsupported-phone-selection';
import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';
import type { resolvePhoneIntent } from '@/app/api/chat/ogabassey-phone-intent';
import { readBatteryHealthIntent } from '@/app/api/chat/read-battery-health-intent';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';

import { phoneShoppingSpecTopics } from './phone-shopping-spec-topics';
import { referencesPreviousComparison } from './references-previous-comparison';
import { resolvePhoneRequirementClauses } from './resolve-phone-requirement-clauses';
import { verifiesFamilySuffix } from './verifies-family-suffix';

function sameOptions(
  first: readonly (string | number)[],
  second: readonly (string | number)[]
) {
  return (
    first.length === second.length &&
    first.every((value) => second.includes(value))
  );
}

function sameBudget(
  first?: ShoppingPlan['budget'],
  second?: ShoppingPlan['budget']
) {
  return (
    first?.amount === second?.amount &&
    first?.exclusive === second?.exclusive &&
    first?.currency === second?.currency
  );
}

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
  const clarify =
    plan.intent === 'clarify' ||
    (plan.intent === 'compare' && targets.length < 2);
  if (!clarify && !targets.length) return null;
  const topic =
    plan.priority &&
    plan.priority in phoneShoppingSpecTopics &&
    !(plan.priority === 'battery' && readBatteryHealthIntent(latest))
      ? phoneShoppingSpecTopics[
          plan.priority as keyof typeof phoneShoppingSpecTopics
        ]
      : undefined;
  // Keep the SKU for the same hardware even when the shopper changes
  // their budget. Only the current merchant listing supplies its facts.
  const priorIndices = targets.map((target, index) => {
    const reference = plan.targets[index].reference;
    const previousIndex =
      reference ??
      (prior?.targets.filter((t) => t.model === target.model).length === 1
        ? prior.targets.findIndex((t) => t.model === target.model)
        : undefined);
    return previousIndex;
  });
  const pins = targets.map((target, index) => {
    const previousIndex = priorIndices[index];
    if (previousIndex === undefined) return null;
    const previous = prior?.targets[previousIndex];
    const pin = prior?.selectedSkus?.[previousIndex];
    return previous &&
      pin &&
      previous.model === target.model &&
      sameOptions(previous.storage, target.storage) &&
      sameOptions(previous.colors, target.colors) &&
      sameOptions(previous.conditions, target.conditions)
      ? pin
      : null;
  });
  // A technical detour can reorder the same comparison. Preserve the
  // recommendation only for an unambiguous one-to-one mapping of all choices.
  const previousIndex = prior?.suggestion?.index;
  const pickIndex =
    previousIndex === undefined ? -1 : priorIndices.indexOf(previousIndex);
  const carry =
    plan.intent === 'compare' &&
    plan.technicalDiscussion &&
    pickIndex >= 0 &&
    prior?.targets.length === targets.length &&
    new Set(priorIndices).size === targets.length &&
    sameBudget(prior.budget, plan.budget) &&
    targets.every((target, index) => {
      const ref = priorIndices[index];
      if (ref === undefined || !prior.productIds?.[ref]) return false;
      const old = prior.targets[ref];
      return (
        old &&
        !old.unverifiedRequirements &&
        !target.unverifiedRequirements &&
        old.model === target.model &&
        sameBudget(old.budget, target.budget) &&
        sameOptions(old.storage, target.storage) &&
        sameOptions(old.colors, target.colors) &&
        sameOptions(old.conditions, target.conditions)
      );
    });
  const pinnedProducts = pins.flatMap((pin) => (pin ? [pin.productId] : []));
  const state: ShoppingState =
    clarify && prior
      ? prior
      : {
          version: 1,
          targets,
          budget: plan.budget,
          ...(pins.some(Boolean) ? { selectedSkus: pins } : {}),
          ...(pinnedProducts.length && pinnedProducts.length === targets.length
            ? { productIds: pinnedProducts }
            : {}),
        };
  const previous =
    plan.intent === 'recommend' && plan.buyingGoal?.explain
      ? prior?.suggestion
      : undefined;
  const productId = previous && prior?.productIds?.[previous.index];
  return {
    carriedSuggestion:
      carry && prior?.suggestion
        ? { ...prior.suggestion, index: pickIndex }
        : undefined,
    previousPick:
      previous && productId
        ? { productId, gb: previous.gb, condition: previous.condition }
        : undefined,
    latest,
    inheritedRequests: [],
    targets: clarify ? [] : targets.map(({ model }) => model),
    topic,
    selectionFor(_model: string, index = 0) {
      const variantId = pins[index]?.variantId;
      if (variantId && targets[index]) return { ...targets[index], variantId };
      return (
        targets[index] ?? {
          storage: [],
          colors: [],
          conditions: [],
          budget: undefined,
          unverifiedRequirements: undefined,
        }
      );
    },
    productIdFor(index: number) {
      if (pins[index]) return pins[index].productId;
      const reference = carry
        ? priorIndices[index]
        : plan.targets[index]?.reference;
      const previous =
        reference === undefined ? undefined : prior?.targets[reference];
      const current = targets[index];
      if (
        reference === undefined ||
        !previous ||
        !current ||
        previous.model !== current.model ||
        !sameOptions(previous.storage, current.storage) ||
        !sameOptions(previous.colors, current.colors) ||
        !sameOptions(previous.conditions, current.conditions) ||
        !sameBudget(previous.budget, current.budget) ||
        !sameBudget(prior?.budget, plan.budget)
      )
        return undefined;
      return prior?.productIds?.[reference];
    },
    unsupportedSelection: plan.unverifiedRequirements === true,
    compareWithMissingReference: clarify,
    budget: plan.budget
      ? { amount: plan.budget.amount, exclusive: plan.budget.exclusive }
      : undefined,
    outcome:
      plan.intent === 'recommend'
        ? ('recommend' as const)
        : plan.technicalDiscussion
          ? ('technical' as const)
          : ('facts' as const),
    practicalAdvice: plan.practicalAdvice,
    decisionNeed: plan.decisionNeed,
    researchFocus: plan.researchFocus,
    compareStorage: plan.priority === 'storage',
    buyingGoal:
      plan.intent === 'recommend'
        ? (plan.buyingGoal ?? {
            use:
              plan.priority === 'price'
                ? ('savings' as const)
                : ('everyday' as const),
            preferredGB: null,
          })
        : undefined,
    qualitative:
      Boolean(topic) &&
      (plan.intent === 'recommend' || plan.intent === 'compare'),
    state,
  } satisfies NonNullable<ReturnType<typeof resolvePhoneIntent>> & {
    carriedSuggestion?: ShoppingState['suggestion'];
    previousPick?: {
      productId: string;
      gb: number;
      condition?: NonNullable<ShoppingState['suggestion']>['condition'];
    };
    state: ShoppingState;
    productIdFor: (index: number) => string | undefined;
    budget?: { amount: number; exclusive: boolean };
    outcome: 'recommend' | 'technical' | 'facts';
    practicalAdvice?: string;
    decisionNeed?: string;
    researchFocus: ShoppingPlan['researchFocus'];
    compareStorage: boolean;
    buyingGoal?: ShoppingPlan['buyingGoal'];
    qualitative: boolean;
  };
}
