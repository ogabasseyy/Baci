import { actionSchema } from '@/schemas/ekaette-shopping-action';
import {
  type ShoppingPlan,
  shoppingPlanSchema,
} from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { bindDiscovery } from './bind-discovery';
import { resolveShoppingTargets } from './resolve-shopping-targets';
import { sameBudget } from './same-budget';

export function decisionCriteria(
  plan: Pick<
    ShoppingPlan,
    'priority' | 'researchFocus' | 'continuesDecision' | 'intent'
  >,
  prior?: ShoppingState
) {
  const previous =
    plan.continuesDecision &&
    ['recommend', 'compare', 'clarify', 'discover'].includes(plan.intent)
      ? prior?.coaching
      : undefined;
  return {
    priority: plan.priority ?? previous?.priority ?? null,
    researchFocus:
      plan.researchFocus ??
      (!plan.priority || plan.priority === previous?.priority
        ? previous?.researchFocus
        : undefined),
  };
}

export function resolveShoppingAction(
  raw: unknown,
  text: string,
  currency: string,
  prior?: ShoppingState
) {
  const action = actionSchema.safeParse(raw).data;
  const candidates = prior?.targets.map((t) => t.budget ?? prior.budget) ?? [];
  const common =
    candidates[0] && candidates.every((t) => sameBudget(t, candidates[0]))
      ? candidates[0]
      : undefined;
  const previousLimit =
    prior?.coaching && action?.targets.every((item) => item.anchor === 'named')
      ? prior.budget
      : (common ?? prior?.budget);
  if (
    !action ||
    action.readAnchor ||
    !['recommend', 'lookup', 'compare'].includes(action.intent) ||
    !action.targets.length ||
    (action.intent === 'compare' && action.targets.length !== 2) ||
    (action.clearBudget && action.budget) ||
    (action.needsBudget && !previousLimit && !action.budget)
  )
    return null;
  const resolved = resolveShoppingTargets(
    action,
    text,
    currency,
    prior,
    previousLimit
  );
  if (!resolved) return null;
  const { indices, budget, saved, query, targets, splitLimit, requestedLimit } =
    resolved;
  if (
    action.buyingGoal?.explain &&
    (!prior?.suggestion ||
      !indices.has(prior.suggestion.index) ||
      !prior.productIds?.[prior.suggestion.index])
  )
    return null;
  const {
    unitHealth: sharedHealth,
    clearBudget: _clear,
    needsBudget: _needs,
    ...rest
  } = action;
  const checks = new Set(
    action.targets.map((t) => t.unitHealth ?? sharedHealth)
  );
  if (checks.size > 1 || (sharedHealth && !checks.has(sharedHealth)))
    return null;
  const [unitHealth] = checks;
  const plan = shoppingPlanSchema.safeParse({
    ...rest,
    ...decisionCriteria(action, prior),
    budget,
    targets,
  }).data;
  return plan
    ? {
        plan,
        saved,
        query,
        ...(splitLimit &&
        requestedLimit &&
        action.targets.length === 1 &&
        targets[0].reference !== undefined
          ? { untouchedBudget: requestedLimit }
          : {}),
        ...(unitHealth ? { unitHealth } : {}),
      }
    : null;
}
export type ResolvedAction = NonNullable<
  ReturnType<typeof resolveShoppingAction>
>;

// A price clarification must bind discovery cards, saved comparison slots
// and edits exactly as a direct lookup would. Resolve once, before pausing.
export function resolveCatalogueAction(
  proposed: ShoppingPlan & { clearBudget?: boolean },
  previous: ShoppingState | undefined,
  latest: string,
  currency: string
) {
  const bound = bindDiscovery(proposed, previous);
  if (!bound) return;
  const { prior, plan } = bound;
  const action = resolveShoppingAction(
    {
      ...plan,
      targets: plan.targets.map((item) => {
        if ('anchor' in item) return item;
        const { optionEvidence: _evidence, ...target } = item;
        const reference =
          prior?.targets.length === 1 &&
          prior.targets[0]?.model === target.model.toLowerCase() &&
          target.reference !== undefined
            ? 0
            : target.reference;
        return {
          ...target,
          reference,
          anchor: reference === undefined ? 'named' : 'saved',
        };
      }),
    },
    latest,
    currency,
    prior
  );
  if (!action) return;
  return { action, prior, plan };
}
