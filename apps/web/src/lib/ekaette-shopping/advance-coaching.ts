import type { ShoppingAction } from '@/schemas/ekaette-shopping-action';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { decisionCriteria } from './resolve-shopping-action';
import { sameBudget } from './same-budget';

type Requirements = NonNullable<ShoppingPlan['requirements']>;
type Question = NonNullable<ShoppingPlan['missingDecisionInput']>;
export type DecisionEvidence = {
  objective?: NonNullable<ShoppingState['coaching']>['objective'];
  category?: NonNullable<ShoppingState['coaching']>['category'];
  budget?: NonNullable<ShoppingPlan['budget']>;
  options: Requirements;
};

// Question ownership and value ownership are independent. This reducer has
// no access to messages, model prose or provider credentials.
export function advanceCoaching(
  plan: ShoppingAction,
  missing: Question,
  prior: ShoppingState | undefined,
  evidence: DecisionEvidence
) {
  // A discovery checkpoint may contain only its ceiling and product
  // slots. Slot IDs in this connector are exclusively phone models.
  const priorCategory =
    prior?.coaching?.category ??
    (prior?.displayed?.some(Boolean) || prior?.targets.length
      ? 'phones'
      : undefined);
  const sameCategory =
    !evidence.category || !priorCategory || priorCategory === evidence.category;
  const continuing =
    !!prior && !!(plan.continuesDecision || plan.needsBudget) && sameCategory;
  const previous = continuing ? prior?.coaching : undefined;
  const requirements = { ...previous?.requirements };
  const pending = new Set(previous?.pendingAxes);
  function update<K extends keyof Requirements>(axis: K) {
    const proposed = plan.requirements?.[axis];
    if (!proposed?.length) {
      if (plan.clearRequirements?.includes(axis)) {
        delete requirements[axis];
        pending.delete(axis);
      }
      return;
    }
    const confirmed = new Set<string | number>([
      ...(evidence.options[axis] ?? []),
      ...(!pending.has(axis) ? (requirements[axis] ?? []) : []),
    ]);
    if (proposed.every((value) => confirmed.has(value))) {
      requirements[axis] = proposed;
      pending.delete(axis);
    } else {
      delete requirements[axis];
      pending.add(axis);
    }
  }
  update('storage');
  update('colors');
  update('conditions');
  const priorLimit = continuing ? (prior?.budget ?? null) : null;
  const limit = evidence.budget;
  const budget =
    plan.needsBudget || plan.clearBudget
      ? null
      : !plan.budget
        ? previous?.missingDecisionInput === 'budget'
          ? (limit ?? priorLimit)
          : priorLimit
        : limit &&
            limit.currency === plan.budget.currency &&
            limit.amount === plan.budget.amount
          ? limit
          : !limit && sameBudget(plan.budget, priorLimit)
            ? priorLimit
            : null;
  const criteria = decisionCriteria(
    { ...plan, continuesDecision: continuing },
    prior
  );
  const question: Question =
    !plan.clearBudget && plan.budget && !budget
      ? 'budget'
      : missing === 'budget' && (budget || plan.clearBudget)
        ? criteria.priority
          ? 'candidates'
          : 'priority'
        : missing;
  const state: ShoppingState = {
    ...(continuing && prior
      ? prior
      : { version: 1 as const, targets: [], journey: prior?.journey }),
    ...(plan.needsBudget && continuing && prior
      ? {
          targets: prior.targets.map(({ budget: _limit, ...target }) => target),
        }
      : {}),
    budget,
    coaching: {
      ...criteria,
      // Retain only the closed goal fields. Fresh ranking supplies prose
      // after the new price limit and inventory have both been checked.
      ...(plan.needsBudget && plan.buyingGoal
        ? { buyingGoal: plan.buyingGoal }
        : {}),
      objective:
        evidence.objective ??
        previous?.objective ??
        (plan.intent === 'discover' ? 'discover' : undefined),
      category: evidence.category ?? previous?.category,
      missingDecisionInput: question,
      ...(pending.size ? { pendingAxes: [...pending] } : {}),
      ...(Object.keys(requirements).length ? { requirements } : {}),
      unverifiedRequirements:
        plan.unitHealth === 'requirement' ||
        (plan.unverifiedRequirements ??
          previous?.unverifiedRequirements ??
          false),
    },
  };
  return { state, question, criteria };
}
