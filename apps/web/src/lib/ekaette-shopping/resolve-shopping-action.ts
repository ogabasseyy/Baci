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
import { applyChoice, resolveAnchor } from './choice-transition';
import { readShoppingAmounts } from './read-shopping-amounts';
import { actionSchema, type ShoppingAction } from './shopping-action-schema';
import { suggestedPhoneTarget } from './suggested-phone-target';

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
type ActionTarget = ShoppingAction['targets'][number];

// Check identifiers and scalar provenance only. The planner owns scope,
// intent, alternatives, negation and references. Do not reconstruct prose.
function identifiers(text: string) {
  const names = matchOgabasseyPhoneModels(text).map((item) => item.model);
  const tokens = words(normalizePhoneStorageUnits(text));
  const literal = ` ${tokens.join(' ').replaceAll(/\bgrey\b/gu, 'gray')} `;
  return {
    model(model: string, pair: ActionTarget[]) {
      if (names.includes(model)) return true;
      const [family, id, ...edition] = model.split(' ');
      return (
        pair.length === 2 &&
        !edition.length &&
        !!id &&
        tokens.includes(family) &&
        tokens.includes(id) &&
        pair.every((t) => t.model.toLowerCase().startsWith(`${family} `)) &&
        !names.some((n) => n.startsWith(`${model} `))
      );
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
function canonical(value: string) {
  const matches = matchOgabasseyPhoneModels(value);
  const [one] = matches;
  return matches.length === 1 && one.start === 0 && one.end === value.length
    ? one.model
    : undefined;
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
  if (
    !action ||
    action.readAnchor ||
    !['recommend', 'lookup', 'compare'].includes(action.intent) ||
    !action.targets.length ||
    (action.intent === 'compare' && action.targets.length !== 2) ||
    (action.clearBudget && action.budget) ||
    (action.needsBudget && !prior?.budget && !action.budget)
  )
    return null;
  const evidence = identifiers(text);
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
  if (!validBudget(action.budget, prior?.budget)) return null;
  const budget = action.clearBudget
    ? null
    : (action.budget ?? prior?.budget ?? null);
  if (budget && budget.currency !== currency) return null;
  const query: Target[] = [];
  const saved: Target[] = [];
  const targets: ShoppingPlan['targets'] = [];
  const indices = new Set<number>();
  for (const item of action.targets) {
    const index = resolveAnchor(item, prior);
    if (index === null || (index !== undefined && indices.has(index)))
      return null;
    if (index !== undefined) indices.add(index);
    const old = index === undefined ? undefined : prior?.targets[index];
    const model = canonical(item.model);
    if (
      !model ||
      (old
        ? canonical(old.model) !== model
        : !evidence.model(model, action.targets))
    )
      return null;
    if (
      !item.storage.every(
        (size) => evidence.size(size) || old?.storage.includes(size)
      ) ||
      !item.colors.every(
        (color) => evidence.finish(color) || old?.colors.includes(color)
      )
    )
      return null;
    const pick = suggestedPhoneTarget(prior, index);
    if (item.reuse?.length && (!pick || item.anchor !== 'recommendation'))
      return null;
    const change = applyChoice({
      axes,
      previous: old ? attributes(old) : {},
      set: attributes(item),
      clear: item.clear,
      exclude: { conditions: item.excludeConditions ?? [] },
      temporary: pick
        ? Object.fromEntries((item.reuse ?? []).map((key) => [key, pick[key]]))
        : {},
    });
    if (!change || !validBudget(item.budget ?? null, old?.budget)) return null;
    const initial = old?.budget ?? prior?.budget;
    if (
      item.comparator &&
      (!initial ||
        item.budget !== undefined ||
        action.clearBudget ||
        action.budget)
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
        ? action.clearBudget || action.budget
          ? undefined
          : old?.budget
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
      ...(item.unverifiedRequirements ||
      action.unverifiedRequirements ||
      old?.unverifiedRequirements
        ? { unverifiedRequirements: true }
        : {}),
    };
    const next = fields.safeParse({ ...common, ...change.saved }).data;
    const filter = fields.safeParse({ ...common, ...change.query }).data;
    if (!next || !filter) return null;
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
  const { clearBudget: _clear, needsBudget: _needs, ...rest } = action;
  const plan = shoppingPlanSchema.safeParse({ ...rest, budget, targets }).data;
  return plan ? { plan, saved, query } : null;
}
export type ResolvedAction = NonNullable<
  ReturnType<typeof resolveShoppingAction>
>;
