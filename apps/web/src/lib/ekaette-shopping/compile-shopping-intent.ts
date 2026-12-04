import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';
import type { resolvePhoneIntent } from '@/app/api/chat/ogabassey-phone-intent';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';

const topics = {
  camera: 'camera specifications',
  battery: 'battery and charging specifications',
  performance: 'processor and memory specifications',
  expandable_storage: 'expandable storage support',
  display: 'display specifications',
  sim: 'SIM and eSIM support',
  water_resistance: 'water resistance rating',
  specs: 'key technical specifications',
} as const;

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
  prior?: ShoppingState
) {
  if (
    plan.intent === 'other' ||
    (plan.budget && plan.budget.currency !== currency) ||
    plan.targets.some(({ budget }) => budget && budget.currency !== currency)
  )
    return null;
  const selected = plan.targets.map((item) => {
    const matches = matchOgabasseyPhoneModels(item.model);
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
    const previousBudget =
      referenced?.model === matched.model
        ? referenced.budget
        : matchingPrior?.length === 1
          ? matchingPrior[0].budget
          : undefined;
    const budget = item.budget === undefined ? previousBudget : item.budget;
    return {
      model: matched.model,
      storage: Array.from(new Set(item.storage)),
      colors: Array.from(
        new Set(item.colors.map((color) => color.replace('grey', 'gray')))
      ),
      conditions: Array.from(new Set(item.conditions)),
      ...(budget?.currency === currency ? { budget } : {}),
    };
  });
  const targets = selected.filter((item) => item !== null);
  if (targets.length !== selected.length) return null;
  const clarify =
    plan.intent === 'clarify' ||
    (plan.intent === 'compare' && targets.length < 2);
  if (!clarify && !targets.length) return null;
  const topic =
    plan.priority && plan.priority in topics
      ? topics[plan.priority as keyof typeof topics]
      : undefined;
  const state: ShoppingState =
    clarify && prior ? prior : { version: 1, targets, budget: plan.budget };
  return {
    latest: '',
    inheritedRequests: [],
    targets: clarify ? [] : targets.map(({ model }) => model),
    topic,
    selectionFor(_model: string, index = 0) {
      return (
        targets[index] ?? {
          storage: [],
          colors: [],
          conditions: [],
          budget: undefined,
        }
      );
    },
    productIdFor(index: number) {
      const reference = plan.targets[index]?.reference;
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
    compareStorage: plan.priority === 'storage',
    qualitative: plan.intent === 'recommend' && Boolean(topic),
    state,
  } satisfies NonNullable<ReturnType<typeof resolvePhoneIntent>> & {
    state: ShoppingState;
    productIdFor: (index: number) => string | undefined;
    budget?: { amount: number; exclusive: boolean };
    compareStorage: boolean;
    qualitative: boolean;
  };
}
