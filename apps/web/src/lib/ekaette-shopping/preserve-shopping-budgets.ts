import { analyzeFastCatalogBudget } from '@/app/api/chat/fast-catalog-budget';
import { normalizeCatalogModelPunctuation } from '@/app/api/chat/fast-catalog-language';
import { getMixedPhoneComparisonClauses } from '@/app/api/chat/get-mixed-phone-comparison-clauses';
import { getOgabasseyComparisonBudgets } from '@/app/api/chat/get-ogabassey-comparison-budgets';
import { getOgabasseyComparisonClause } from '@/app/api/chat/get-ogabassey-comparison-clause';
import { getReferencedPhoneComparisonClauses } from '@/app/api/chat/get-referenced-phone-comparison-clauses';
import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';
import { CLEAR_SHOPPING_BUDGET } from '@/config/clear-shopping-budget-pattern';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { projectShoppingPlanTarget } from './project-shopping-plan-target';
import { referencesPreviousComparison } from './references-previous-comparison';
import { resolveProposedModels } from './resolve-proposed-models';

const REFERENCED_CEILING =
  /\b(first|second|former|latter)(?:\s+(?:one|phone|option|model))?(?:\s*[,;:]\s*|\s+)(?:(?:keep|cap|limit)\s+(?:it\s+)?|(?:must|should|needs to|has to)\s+(?:be|cost|stay)\s+)?(?=under\b|below\b|within\b|up to\b|less than\b|at most\b|(?:no|not) more than\b)/gi;
const EXPLICIT_TARGET_SCOPE =
  /\b(?:for|on|keep|cap|limit)\s+(?:the\s+)?(first|second|former|latter)\b/gi;
const NAMED_CEILING =
  /^\s+(?:(?:must|should|needs to|has to)\s+(?:be|cost|stay)\s+)?(?:under|below|within|up to|less than|at most|(?:no|not) more than)\b/i;
const KEEP_OTHER_TARGET =
  /\b(?:keep|leave)\s+(?:the\s+)?(?:first|second|former|latter)(?:\s+(?:one|phone|model|option))?\s+(?:as before|as is|unchanged)\b/i;

function referenceIndex(label: string) {
  return /^(?:first|former)$/i.test(label) ? 0 : 1;
}

export function budgetRemovalScope(text: string, removal: RegExpExecArray) {
  const prefix = text.slice(0, removal.index);
  const suffix = text.slice(removal.index + removal[0].length);
  const scope =
    /^\s+(?:for|on)\s+([^;,!?.]+)/i.exec(suffix)?.[1] ??
    /(?:^|[;.!?]\s*)(?:for|on)\s+([^,;.!?]+),\s*$/i.exec(prefix)?.[1];
  if (!scope) return null;
  const ordinal = /^(?:the\s+)?(first|second|former|latter)\b/i.exec(
    scope.trim()
  );
  if (ordinal) return { index: referenceIndex(ordinal[1]) };
  const models = matchOgabasseyPhoneModels(scope);
  return models.length === 1 ? { model: models[0].model } : null;
}

export function appliesToBudgetTarget(
  scope: NonNullable<ReturnType<typeof budgetRemovalScope>>,
  target: ShoppingPlan['targets'][number],
  index: number,
  prior?: ShoppingState
) {
  const model = matchOgabasseyPhoneModels(target.model)[0]?.model;
  if ('model' in scope) return scope.model === model;
  if (target.reference !== undefined) return scope.index === target.reference;
  const previous = prior?.targets[scope.index];
  return previous
    ? model !== undefined &&
        matchOgabasseyPhoneModels(previous.model)[0]?.model === model &&
        (index === scope.index ||
          !prior?.targets.some(
            (other, position) =>
              position !== scope.index &&
              matchOgabasseyPhoneModels(other.model)[0]?.model === model
          ))
    : scope.index === index;
}

export function preserveShoppingBudgets(
  proposal: ShoppingPlan,
  text: string,
  currency: string,
  explicitBudget?: { amount: number; exclusive: boolean },
  prior?: ShoppingState,
  transcriptBudget?: { amount: number; exclusive: boolean }
) {
  // Bind positional ceilings only after aligning the complete targets.
  const plan =
    proposal.technicalDiscussion && proposal.intent === 'compare'
      ? resolveProposedModels(proposal, text, true, false).plan
      : proposal;
  if (!explicitBudget) {
    const budgetReference = analyzeFastCatalogBudget(text, currency);
    const removal = CLEAR_SHOPPING_BUDGET.exec(text);
    const scope = removal ? budgetRemovalScope(text, removal) : null;
    const keepPair =
      scope && prior?.targets.length === 2 && KEEP_OTHER_TARGET.test(text);
    const targets = keepPair
      ? prior.targets.map(projectShoppingPlanTarget)
      : plan.targets;
    const namedModels = matchOgabasseyPhoneModels(text);
    const switchedModel =
      prior &&
      namedModels.some(
        ({ model }) =>
          !prior.targets.some(
            (target) =>
              matchOgabasseyPhoneModels(target.model)[0]?.model === model
          )
      );
    const canUseTranscriptBudget =
      !prior ||
      (budgetReference.referencesPriorBudget &&
        !prior.targets.some((target) => target.budget));
    const priorBudget =
      prior?.budget?.currency === currency
        ? prior.budget
        : transcriptBudget && canUseTranscriptBudget
          ? { ...transcriptBudget, currency }
          : null;
    const expandsComparison =
      targets.length === 2 &&
      (prior?.targets.length ?? 1) === 1 &&
      namedModels.length === 1 &&
      !!getReferencedPhoneComparisonClauses(text);
    const sharedBudget =
      (switchedModel || expandsComparison) &&
      !budgetReference.referencesPriorBudget
        ? null
        : priorBudget;
    const originalComparison =
      budgetReference.priorBudgetComparison === 'original' &&
      transcriptBudget?.amount === sharedBudget?.amount
        ? transcriptBudget?.exclusive
        : undefined;
    return {
      ...plan,
      intent: keepPair ? 'compare' : plan.intent,
      budget:
        removal || !sharedBudget
          ? null
          : {
              ...sharedBudget,
              exclusive:
                originalComparison ??
                (sharedBudget.exclusive ||
                  budgetReference.priorBudgetComparison === 'strict'),
            },
      targets: targets.map((target, index) => ({
        ...target,
        budget:
          removal &&
          (!scope || appliesToBudgetTarget(scope, target, index, prior))
            ? null
            : expandsComparison &&
                !budgetReference.referencesPriorBudget &&
                index === 0
              ? (prior?.targets[0]?.budget ?? priorBudget ?? undefined)
              : scope && sharedBudget
                ? (prior?.targets[target.reference ?? index]?.budget ??
                  sharedBudget)
                : undefined,
      })),
    };
  }
  const normalized = normalizeCatalogModelPunctuation(text);
  const named = matchOgabasseyPhoneModels(normalized);
  const scoped =
    named.length === 2
      ? getOgabasseyComparisonBudgets(
          [0, 1].map((index) =>
            getOgabasseyComparisonClause(normalized, named, index)
          ),
          named[0].end,
          currency
        )
      : undefined;
  if (scoped === null) return null;
  if (
    named.length === 1 &&
    prior?.targets.length === 2 &&
    plan.targets.length === 2 &&
    referencesPreviousComparison(normalized) &&
    NAMED_CEILING.test(normalized.slice(named[0].end))
  ) {
    const models = plan.targets.map(
      ({ model }) => matchOgabasseyPhoneModels(model)[0]?.model
    );
    const mixed = getMixedPhoneComparisonClauses(normalized, named[0], models);
    if (mixed) {
      const limits = mixed.map((clause) =>
        analyzeFastCatalogBudget(clause, currency)
      );
      if (
        limits.some(
          (limit) =>
            limit.invalid ||
            limit.unsupportedCurrency ||
            limit.ambiguousCurrency
        )
      )
        return null;
      return {
        ...plan,
        budget: prior.budget?.currency === currency ? prior.budget : null,
        targets: plan.targets.map((target, index) => {
          const price = limits[index].price;
          return {
            ...target,
            budget: price ? { ...price, currency } : undefined,
          };
        }),
      };
    }
    const targets = plan.targets.map((target, index) => ({
      ...target,
      budget:
        models[index] === named[0].model
          ? { ...explicitBudget, currency }
          : undefined,
    }));
    if (targets.filter(({ budget }) => budget).length === 1)
      return { ...plan, budget: prior.budget, targets };
  }
  if (!scoped && named.length < 2 && plan.targets.length === 2) {
    const references = [...normalized.matchAll(REFERENCED_CEILING)];
    const limits = new Map<number, NonNullable<ShoppingPlan['budget']>>();
    for (const [index, reference] of references.entries()) {
      const number = referenceIndex(reference[1]);
      const clause = normalized.slice(
        reference.index,
        references[index + 1]?.index
      );
      const price = analyzeFastCatalogBudget(clause, currency).price;
      if (price) limits.set(number, { ...price, currency });
    }
    for (const match of normalized.matchAll(EXPLICIT_TARGET_SCOPE)) {
      const index = referenceIndex(match[1]);
      const budget = plan.targets.find(
        ({ reference }) => reference === index
      )?.budget;
      if (
        !limits.has(index) &&
        budget?.currency === currency &&
        budget.amount === explicitBudget.amount &&
        budget.exclusive === explicitBudget.exclusive
      )
        limits.set(index, budget);
    }
    if (
      limits.size &&
      plan.targets.some(
        ({ reference }) => reference !== undefined && limits.has(reference)
      )
    ) {
      return {
        ...plan,
        budget: prior?.budget?.currency === currency ? prior.budget : null,
        targets: plan.targets.map((target) => ({
          ...target,
          budget:
            target.reference === undefined
              ? undefined
              : limits.get(target.reference),
        })),
      };
    }
  }
  return {
    ...plan,
    budget: scoped ? null : { ...explicitBudget, currency },
    targets: plan.targets.map((target, index) => {
      const price = scoped?.[index];
      return { ...target, budget: price ? { ...price, currency } : null };
    }),
  };
}
