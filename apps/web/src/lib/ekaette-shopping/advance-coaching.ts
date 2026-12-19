import type { ShoppingAction } from '@/schemas/ekaette-shopping-action';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { decisionCriteria } from './resolve-shopping-action';
import { sameBudget } from './same-budget';

type Requirements = NonNullable<ShoppingPlan['requirements']>;
type Question = NonNullable<ShoppingPlan['missingDecisionInput']>;
export type DecisionEvidence = {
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
  const previous = plan.continuesDecision ? prior?.coaching : undefined;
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
  const priorLimit = previous ? (prior?.budget ?? null) : null;
  const limit = evidence.budget;
  const budget = plan.clearBudget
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
  const criteria = decisionCriteria(plan, prior);
  const question: Question =
    !plan.clearBudget && plan.budget && !budget
      ? 'budget'
      : missing === 'budget' && (budget || plan.clearBudget)
        ? criteria.priority
          ? 'candidates'
          : 'priority'
        : missing;
  const state: ShoppingState = {
    ...(previous && prior
      ? prior
      : { version: 1 as const, targets: [], journey: prior?.journey }),
    budget,
    coaching: {
      ...criteria,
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
