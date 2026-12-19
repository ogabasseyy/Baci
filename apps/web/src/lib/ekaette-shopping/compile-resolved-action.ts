import type { resolvePhoneIntent } from '@/app/api/chat/ogabassey-phone-intent';
import { readBatteryHealthIntent } from '@/app/api/chat/read-battery-health-intent';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { carryTechnicalSuggestion } from './carry-technical-suggestion';
import {
  capabilityTopics,
  phoneShoppingSpecTopics,
} from './phone-shopping-spec-topics';
import type { ResolvedAction } from './resolve-shopping-action';
import { sameBudget } from './same-budget';
import { sameOptions } from './same-options';
import { selectionPins } from './selection-projection';
import { shoppingGoal } from './shopping-goal';

// Apply resolved filters without reconstructing intent from shopper prose.
// Only the legacy adapter may infer the prior choice from a model name.
export function compileResolvedAction(
  action: Pick<ResolvedAction, 'plan' | 'query' | 'saved'>,
  prior: ShoppingState | undefined,
  latest: string,
  source: 'planner' | 'legacy' = 'planner'
) {
  const semantic = source === 'planner';
  const { plan, query: targets, saved } = action;
  const { goal, featurePair } = shoppingGoal(plan);
  const clarify =
    plan.intent === 'clarify' ||
    (plan.intent === 'compare' && targets.length < 2);
  if (!clarify && !targets.length) return null;
  const topic =
    plan.technicalDiscussion && plan.technicalTopic
      ? capabilityTopics[plan.technicalTopic]
      : plan.priority &&
          plan.priority in phoneShoppingSpecTopics &&
          (semantic ||
            !(plan.priority === 'battery' && readBatteryHealthIntent(latest)))
        ? phoneShoppingSpecTopics[
            plan.priority as keyof typeof phoneShoppingSpecTopics
          ]
        : undefined;

  const { priorIndices, pins } = selectionPins(plan, prior, targets, semantic);
  const carriedSuggestion = carryTechnicalSuggestion(
    plan,
    targets,
    priorIndices,
    prior
  );
  // Inspections can temporarily broaden a query. Carry the saved pin only
  // when its actual preferences still match, without pinning the search.
  const savedPins = semantic
    ? selectionPins(plan, prior, saved, true).pins
    : pins;
  const pinnedProducts = savedPins.map((pin) => pin?.productId ?? null);
  const state: ShoppingState =
    clarify && prior
      ? prior
      : {
          version: 1,
          targets: saved,
          budget: plan.budget,
          ...(savedPins.some(Boolean) ? { selectedSkus: savedPins } : {}),
          ...(pinnedProducts.some(Boolean)
            ? { productIds: pinnedProducts }
            : {}),
        };
  const previous =
    plan.intent === 'recommend' && plan.buyingGoal?.explain
      ? prior?.suggestion
      : undefined;
  const productId = previous && prior?.productIds?.[previous.index];
  return {
    carriedSuggestion,
    previousPick:
      previous && productId && prior
        ? { prior, productId, gb: previous.gb, condition: previous.condition }
        : undefined,
    latest,
    semantic,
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
      const reference = carriedSuggestion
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
      return prior?.productIds?.[reference] ?? undefined;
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
    modelPreference: featurePair ? plan.modelPreference : null,
    practicalAdvice: plan.practicalAdvice,
    decisionNeed: plan.decisionNeed,
    researchFocus: plan.researchFocus,
    compareStorage: plan.priority === 'storage',
    buyingGoal:
      plan.intent === 'recommend'
        ? (goal ?? {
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
      prior: ShoppingState;
      productId: string;
      gb: number;
      condition?: NonNullable<ShoppingState['suggestion']>['condition'];
    };
    state: ShoppingState;
    productIdFor: (index: number) => string | undefined;
    budget?: { amount: number; exclusive: boolean };
    outcome: 'recommend' | 'technical' | 'facts';
    modelPreference?: ShoppingPlan['modelPreference'];
    practicalAdvice?: string;
    decisionNeed?: string;
    researchFocus: ShoppingPlan['researchFocus'];
    compareStorage: boolean;
    buyingGoal?: ShoppingPlan['buyingGoal'];
    semantic: boolean;
    qualitative: boolean;
  };
}
