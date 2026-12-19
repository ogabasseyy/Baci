import { analyzeFastCatalogBudget } from '@/app/api/chat/fast-catalog-budget';
import { parsePhoneOptions } from '@/app/api/chat/ogabassey-phone-options';
import { actionSchema } from '@/schemas/ekaette-shopping-action';
import {
  type ShoppingPlan,
  shoppingPlanSchema,
} from '@/schemas/ekaette-shopping-plan';
import {
  type ShoppingState,
  shoppingStateSchema,
} from '@/schemas/ekaette-shopping-state';
import { bindDiscovery } from './bind-discovery';
import { canonicalPhoneModel as canonical } from './canonical-phone-model';
import { applyChoice } from './choice-transition';
import { readShoppingAmounts } from './read-shopping-amounts';
import { resolveAnchor } from './resolve-anchor';
import { sameBudget } from './same-budget';
import { sameOptions } from './same-options';
import { identifiers } from './shopping-action-identifiers';
import { suggestedPhoneTarget } from './suggested-phone-target';

type Target = ShoppingState['targets'][number];
const axes = {
  storage: null,
  colors: null,
  conditions:
    shoppingPlanSchema.shape.targets.element.shape.conditions.element.options,
};
const fields = shoppingStateSchema.shape.targets.element;

function attributes(item: Pick<Target, 'colors' | 'storage' | 'conditions'>) {
  return {
    storage: item.storage,
    colors: item.colors,
    conditions: item.conditions,
  };
}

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
  const evidence = identifiers(text, action.targets);
  const conditionsInCatalog = parsePhoneOptions(text).conditions;
  const amounts = readShoppingAmounts(text, currency);
  function validBudget(
    value: ShoppingPlan['budget'],
    previous?: ShoppingPlan['budget']
  ) {
    if (!value) return true;
    if (value.currency !== currency) return false;
    return (
      amounts.has(value.amount) ||
      (previous?.currency === currency &&
        value.amount === previous.amount &&
        (value.exclusive === previous.exclusive ||
          (value.exclusive &&
            analyzeFastCatalogBudget(text, currency).priorBudgetComparison ===
              'strict')))
    );
  }
  if (
    !validBudget(action.budget, previousLimit) &&
    !validBudget(action.budget, prior?.budget)
  )
    return null;
  const continuingBudget = Boolean(
    action.continuesDecision && prior?.coaching && prior.budget
  );
  const requestedLimit = action.clearBudget
    ? null
    : (action.budget ??
      (action.needsBudget ? previousLimit : prior?.budget) ??
      null);
  // Convert a shared ceiling into per-item ceilings before dropping it
  // from one target or adding an independently named product.
  const splitLimit = action.targets.some(
    (item) =>
      (item.budget === null && item.anchor !== 'named' && !action.budget) ||
      (item.anchor === 'named' &&
        !action.budget &&
        !action.needsBudget &&
        !continuingBudget)
  );
  const budget = splitLimit ? null : requestedLimit;
  if (budget && budget.currency !== currency) return null;
  // Repeating the current limit is a no-op. Replacing it or explicitly
  // clearing the budget is distinct from changing an individual ceiling.
  const replacesBudget =
    action.clearBudget || !sameBudget(requestedLimit, prior?.budget);
  const query: Target[] = [];
  const saved: Target[] = [];
  const targets: ShoppingPlan['targets'] = [];
  const indices = new Set<number>();
  for (const item of action.targets) {
    const index = resolveAnchor(item, prior);
    if (
      index === null ||
      (action.intent !== 'compare' && index !== undefined && indices.has(index))
    )
      return null;
    if (index !== undefined) indices.add(index);
    const old = index === undefined ? undefined : prior?.targets[index];
    const requirements =
      action.continuesDecision && item.anchor === 'named'
        ? prior?.coaching?.requirements
        : undefined;
    const model = canonical(item.model);
    if (
      !model ||
      (old ? canonical(old.model) !== model : !evidence.model(model))
    )
      return null;
    const pick = suggestedPhoneTarget(prior, index);
    const fromPick =
      !!pick &&
      item.storage.length === 1 &&
      pick.storage.includes(item.storage[0]) &&
      !evidence.size(item.storage[0]) &&
      !old?.storage.includes(item.storage[0]);
    const storage = fromPick ? [] : item.storage;
    const echoedCondition =
      pick &&
      item.anchor === 'recommendation' &&
      !item.adoptCondition &&
      item.conditions.length === 1 &&
      pick.conditions.includes(item.conditions[0]) &&
      !old?.conditions.includes(item.conditions[0]);
    const conditions = echoedCondition ? [] : item.conditions;
    if (
      !conditions.every(
        (condition) =>
          conditionsInCatalog.includes(condition) ||
          old?.conditions.includes(condition) ||
          requirements?.conditions?.includes(condition) ||
          (item.adoptCondition &&
            item.anchor === 'recommendation' &&
            pick?.conditions.includes(condition))
      ) ||
      !storage.every(
        (size) =>
          evidence.size(size) ||
          old?.storage.includes(size) ||
          requirements?.storage?.includes(size)
      ) ||
      !item.colors.every(
        (color) =>
          evidence.finish(color) ||
          old?.colors.includes(color) ||
          requirements?.colors?.includes(color)
      )
    )
      return null;
    if (item.reuse?.length && (!pick || item.anchor !== 'recommendation'))
      return null;
    const reuse = new Set(item.reuse ?? []);
    if (fromPick) reuse.add('storage');
    if (echoedCondition) reuse.add('conditions');
    // Reading a suggestion preserves all its dimensions. Explicit edits,
    // clears and exclusions take precedence inside applyChoice.
    if (item.anchor === 'recommendation' && (fromPick || echoedCondition)) {
      reuse.add('storage');
      reuse.add('conditions');
    }
    if (item.availableOptions) {
      if (action.intent !== 'lookup') return null;
      if (item.availableOptions !== 'colors')
        reuse.delete(item.availableOptions);
    }
    // An options request ranges over the connector domain. Apply exclusions
    // to that domain, never just the previous selection or its echo.
    const listRemaining =
      item.availableOptions === 'conditions' &&
      item.excludeConditions?.length &&
      (!conditions.length || sameOptions(conditions, old?.conditions ?? []));
    const clear = [
      ...new Set([
        ...(item.clear ?? []),
        ...(action.continuesDecision ? (action.clearRequirements ?? []) : []),
      ]),
    ];
    const change = applyChoice({
      axes,
      previous: old
        ? { ...attributes(old), ...(listRemaining ? { conditions: [] } : {}) }
        : (requirements ?? {}),
      set: {
        ...attributes(item),
        storage,
        conditions: listRemaining ? [] : conditions,
      },
      clear,
      exclude: { conditions: item.excludeConditions ?? [] },
      temporary: pick
        ? Object.fromEntries(Array.from(reuse, (key) => [key, pick[key]]))
        : {},
    });
    if (!change || !validBudget(item.budget ?? null, old?.budget)) return null;
    const initial = old && (old.budget ?? prior?.budget);
    const fallback =
      splitLimit &&
      (old || action.budget || action.needsBudget || continuingBudget)
        ? requestedLimit
        : undefined;
    if (
      item.comparator &&
      (!initial || item.budget !== undefined || replacesBudget)
    )
      return null;
    const originalBudgetExclusive =
      old?.originalBudgetExclusive ?? initial?.exclusive;
    const editedLimit =
      initial && item.comparator
        ? {
            ...initial,
            exclusive:
              item.comparator === 'strict' || originalBudgetExclusive === true,
          }
        : undefined;
    const limit =
      editedLimit ??
      (item.budget === undefined
        ? replacesBudget
          ? fallback
          : (old?.budget ?? fallback)
        : item.budget);
    if (limit && limit.currency !== currency) return null;
    const common = {
      model,
      ...(limit ? { budget: limit } : {}),
      ...(limit &&
      (editedLimit ||
        (old?.budget &&
          limit.amount === old.budget.amount &&
          old.originalBudgetExclusive !== undefined))
        ? { originalBudgetExclusive }
        : {}),
      ...(item.unitHealth === 'requirement' ||
      action.unitHealth === 'requirement' ||
      (action.continuesDecision &&
        prior?.coaching?.pendingAxes?.some(
          (axis) =>
            !clear.includes(axis) &&
            (!item[axis].length ||
              (axis === 'storage'
                ? !item.storage.every(evidence.size)
                : axis === 'colors'
                  ? !item.colors.every(evidence.finish)
                  : !item.conditions.every((condition) =>
                      conditionsInCatalog.includes(condition)
                    )))
        )) ||
      item.unverifiedRequirements ||
      action.unverifiedRequirements ||
      (item.unverifiedRequirements === undefined &&
        action.unverifiedRequirements === undefined &&
        (old?.unverifiedRequirements ||
          (action.continuesDecision &&
            prior?.coaching?.unverifiedRequirements)))
        ? { unverifiedRequirements: true }
        : {}),
    };
    const next = fields.safeParse({ ...common, ...change.saved }).data;
    // An explicit edit on an axis wins over an inconsistent request to
    // broaden that same axis. Echoing the saved value is not a change.
    const axis = item.availableOptions;
    if (
      axis &&
      !(axis === 'conditions' && item.excludeConditions?.length) &&
      (!item[axis].length || sameOptions(item[axis], old?.[axis] ?? []))
    )
      change.query[axis] = [];
    const filter = fields.safeParse({ ...common, ...change.query }).data;
    if (!next || !filter) return null;
    if (
      action.intent === 'compare' &&
      query[0] &&
      index !== undefined &&
      targets[0]?.reference === index &&
      sameOptions(filter.colors, query[0].colors) &&
      sameOptions(filter.conditions, query[0].conditions) &&
      sameOptions(filter.storage, query[0].storage)
    )
      return null;
    saved.push(next);
    query.push(filter);
    const { originalBudgetExclusive: _initial, ...proposal } = filter;
    targets.push({ ...proposal, reference: index });
  }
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
