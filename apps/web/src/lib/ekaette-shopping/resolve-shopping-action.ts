import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';
import { normalizePhoneStorageUnits } from '@/app/api/chat/normalize-phone-storage-units';
import {
  type ShoppingPlan,
  shoppingPlanSchema,
} from '@/schemas/ekaette-shopping-plan';
import {
  type ShoppingState,
  shoppingStateSchema,
} from '@/schemas/ekaette-shopping-state';
import { canonicalPhoneModel as canonical } from './canonical-phone-model';
import { applyChoice, resolveAnchor } from './choice-transition';
import { readShoppingAmounts } from './read-shopping-amounts';
import { sameBudget } from './same-budget';
import { sameOptions } from './same-options';
import { actionSchema, type ShoppingAction } from './shopping-action-schema';
import { suggestedPhoneTarget } from './suggested-phone-target';

import { verifiesFamilySuffix } from './verifies-family-suffix';

type Target = ShoppingState['targets'][number];
const axes = {
  storage: null,
  colors: null,
  conditions:
    shoppingPlanSchema.shape.targets.element.shape.conditions.element.options,
};
const words = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKC')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
const fields = shoppingStateSchema.shape.targets.element;

// Check identifiers and scalar provenance only. The planner owns scope,
// intent, alternatives, negation and references. Do not reconstruct prose.
function identifiers(text: string, targets: ShoppingAction['targets']) {
  const expanded = verifiesFamilySuffix(
    targets.map((t) => canonical(t.model)),
    text,
    targets[1]?.colors
  );
  const names = matchOgabasseyPhoneModels(expanded ?? text).map(
    (item) => item.model
  );
  const tokens = words(normalizePhoneStorageUnits(text));
  const literal = ` ${tokens.join(' ').replaceAll(/\bgrey\b/gu, 'gray')} `;
  return {
    model(model: string) {
      return names.includes(model);
    },
    finish(color: string) {
      return literal.includes(
        ' ' +
          words(color)
            .join(' ')
            .replaceAll(/\bgrey\b/gu, 'gray') +
          ' '
      );
    },
    size(gb: number) {
      return (
        tokens.includes(String(gb)) ||
        tokens.includes(`${gb}gb`) ||
        (gb % 1024 === 0 &&
          (tokens.includes(`${gb / 1024}tb`) ||
            literal.includes(` ${gb / 1024} tb `)))
      );
    },
  };
}
function attributes(item: Pick<Target, 'colors' | 'storage' | 'conditions'>) {
  return {
    storage: item.storage,
    colors: item.colors,
    conditions: item.conditions,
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
  const previousLimit = common ?? prior?.budget;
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
        value.exclusive === previous.exclusive)
    );
  }
  if (
    !validBudget(action.budget, previousLimit) &&
    !validBudget(action.budget, prior?.budget)
  )
    return null;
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
      (item.anchor === 'named' && !action.budget && !action.needsBudget)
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
      !storage.every(
        (size) => evidence.size(size) || old?.storage.includes(size)
      ) ||
      !item.colors.every(
        (color) => evidence.finish(color) || old?.colors.includes(color)
      )
    )
      return null;
    if (item.reuse?.length && (!pick || item.anchor !== 'recommendation'))
      return null;
    const reuse = new Set(item.reuse ?? []);
    if (fromPick) reuse.add('storage');
    if (echoedCondition) reuse.add('conditions');
    if (item.availableOptions) {
      if (action.intent !== 'lookup') return null;
      if (item.availableOptions !== 'colors')
        reuse.delete(item.availableOptions);
    }
    const change = applyChoice({
      axes,
      previous: old ? attributes(old) : {},
      set: { ...attributes(item), storage, conditions },
      clear: item.clear,
      exclude: { conditions: item.excludeConditions ?? [] },
      temporary: pick
        ? Object.fromEntries(Array.from(reuse, (key) => [key, pick[key]]))
        : {},
    });
    if (!change || !validBudget(item.budget ?? null, old?.budget)) return null;
    const initial = old && (old.budget ?? prior?.budget);
    const fallback =
      splitLimit && (old || action.budget || action.needsBudget)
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
      item.unverifiedRequirements ||
      action.unverifiedRequirements ||
      (item.unverifiedRequirements === undefined &&
        action.unverifiedRequirements === undefined &&
        old?.unverifiedRequirements)
        ? { unverifiedRequirements: true }
        : {}),
    };
    const next = fields.safeParse({ ...common, ...change.saved }).data;
    if (item.availableOptions) change.query[item.availableOptions] = [];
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
  const plan = shoppingPlanSchema.safeParse({ ...rest, budget, targets }).data;
  return plan
    ? { plan, saved, query, ...(unitHealth ? { unitHealth } : {}) }
    : null;
}
export type ResolvedAction = NonNullable<
  ReturnType<typeof resolveShoppingAction>
>;
