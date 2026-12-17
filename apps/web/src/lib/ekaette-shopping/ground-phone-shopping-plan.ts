import { fillMissingOptions } from '@/app/api/chat/fill-ogabassey-phone-options';
import { getMixedPhoneComparisonClauses } from '@/app/api/chat/get-mixed-phone-comparison-clauses';
import { getOgabasseyComparisonClause } from '@/app/api/chat/get-ogabassey-comparison-clause';
import { getOgabasseyPhoneSpecTopic } from '@/app/api/chat/get-ogabassey-phone-spec-topic';
import { getReferencedPhoneComparisonClauses } from '@/app/api/chat/get-referenced-phone-comparison-clauses';
import type { resolvePhoneIntent } from '@/app/api/chat/ogabassey-phone-intent';
import { splitSharedPhoneComparisonOptions } from '@/app/api/chat/split-shared-phone-comparison-options';
import {
  type ShoppingPlan,
  shoppingPlanSchema,
} from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { groundedPhoneOptions } from './grounded-phone-options';
import { phoneShoppingSpecTopics } from './phone-shopping-spec-topics';
import { referencedConfiguration } from './read-phone-option-evidence';
import { referencesPreviousComparison } from './references-previous-comparison';
import { resolveLookupReference } from './resolve-lookup-reference';
import { resolveProposedModels } from './resolve-proposed-models';
import { splitOrdinalPhoneClauses } from './split-ordinal-phone-clauses';

const SINGULAR_REFERENCE = /\b(?:it|its|that one|this one)\b/i;
const targetFields = shoppingPlanSchema.shape.targets.element.shape;
type Condition = ShoppingPlan['targets'][number]['conditions'][number];

function isCondition(condition: string): condition is Condition {
  return (
    condition === 'new' || condition === 'used' || condition === 'open_box'
  );
}

export function groundPhoneShoppingPlan({
  latest,
  plan: proposal,
  prior,
  historyIntent,
  semanticPlan = false,
}: {
  semanticPlan?: boolean;
  latest: string;
  plan: ShoppingPlan;
  prior?: ShoppingState;
  historyIntent?: Pick<
    NonNullable<ReturnType<typeof resolvePhoneIntent>>,
    'targets' | 'selectionFor'
  >;
}): ShoppingPlan | null {
  const { plan, models, named, text } = resolveProposedModels(
    proposal,
    latest,
    semanticPlan,
    !prior && !historyIntent
  );
  const topic =
    semanticPlan ||
    (plan.intent === 'recommend' &&
      plan.buyingGoal &&
      (plan.priority === 'storage' ||
        plan.priority === 'price' ||
        !plan.priority))
      ? undefined
      : getOgabasseyPhoneSpecTopic(latest);
  if (topic === null) return null;
  if (plan.intent === 'other') return plan;
  if (plan.intent === 'clarify') return named.length ? null : plan;
  if (plan.intent === 'compare' && plan.targets.length !== 2) return null;
  if (
    plan.buyingGoal?.explain &&
    prior?.suggestion &&
    !prior.productIds?.[prior.suggestion.index]
  )
    return null;
  const previous = prior?.targets ?? [];
  const lookup = !named.length
    ? resolveLookupReference(plan, prior)
    : undefined;

  const { scoped, shared } =
    models.length === 2
      ? splitSharedPhoneComparisonOptions(text)
      : { scoped: text, shared: '' };
  const ordinalClauses = splitOrdinalPhoneClauses(scoped);
  const [first, second] = ordinalClauses ?? [];
  const ordinal = first && !second ? 0 : second && !first ? 1 : undefined;
  const referenceClauses =
    named.length === 1 && models.length === 2
      ? getReferencedPhoneComparisonClauses(scoped)
      : undefined;
  const expandedModels = referenceClauses
    ? previous.length === 1
      ? [previous[0].model, named[0].model]
      : !prior && historyIntent?.targets.length === 2
        ? historyIntent.targets
        : undefined
    : undefined;
  const priorPair =
    previous.length === 2 &&
    referencesPreviousComparison(text) &&
    (named.length === 0 ||
      (named.length === 1 &&
        previous.some(({ model }) => model === named[0].model)));

  if (
    !named.length &&
    previous.length === 2 &&
    ordinal === undefined &&
    models.length === 1 &&
    !lookup &&
    SINGULAR_REFERENCE.test(text)
  )
    return null;

  if (
    plan.targets.some(
      ({ reference }, index) =>
        reference !== undefined && previous[reference]?.model !== models[index]
    )
  )
    return null;

  const expected =
    expandedModels ??
    (priorPair
      ? previous.map(({ model }) => model)
      : named.length
        ? named.map(({ model }) => model)
        : ordinal !== undefined && previous[ordinal]
          ? [previous[ordinal].model]
          : previous.length
            ? models.length === previous.length
              ? previous.map(({ model }) => model)
              : undefined
            : historyIntent?.targets);
  if (expected) {
    if (
      expected.length !== models.length ||
      expected.some((model, index) => model !== models[index])
    )
      return null;
  } else if (
    !models.every((model) => previous.some((target) => target.model === model))
  ) {
    return null;
  }
  if (
    !named.length &&
    ordinal !== undefined &&
    previous[ordinal] &&
    plan.targets.some(
      ({ reference }) => reference !== undefined && reference !== ordinal
    )
  )
    return null;

  const namedPeer =
    priorPair && named.length === 1 ? named[0].model : undefined;
  const mixed = namedPeer
    ? getMixedPhoneComparisonClauses(scoped, named[0], models)
    : undefined;
  const sameModelPair = namedPeer && models[0] === models[1];
  function clauseFor(index: number) {
    if (expandedModels && referenceClauses) return referenceClauses[index];
    if (mixed) return mixed[index];
    if (named.length === 2)
      return getOgabasseyComparisonClause(scoped, named, index);
    if (namedPeer && namedPeer !== models[index]) return '';
    if ((named.length && !sameModelPair) || models.length !== 2) return scoped;
    return ordinalClauses?.[index] ?? scoped;
  }
  const keepsPreviousOrder =
    previous.length === models.length &&
    previous.every(({ model }, index) => model === models[index]);
  const priority = (
    Object.keys(
      phoneShoppingSpecTopics
    ) as (keyof typeof phoneShoppingSpecTopics)[]
  ).find((key) => phoneShoppingSpecTopics[key] === topic);
  const grounded = shoppingPlanSchema.safeParse({
    ...plan,
    priority: priority ?? plan.priority,
    targets: plan.targets.map((target, index) => {
      const technical = semanticPlan && plan.technicalDiscussion;
      const allowPrior =
        technical ||
        !named.length ||
        priorPair ||
        !!expandedModels ||
        target.reference !== undefined;
      const candidates = previous.filter(
        ({ model }) => model === models[index]
      );
      const model = models[index];
      const historySelection =
        !prior && model && historyIntent?.targets[index] === model
          ? historyIntent.selectionFor(model, index)
          : undefined;
      const previousTarget = allowPrior
        ? (previous[
            target.reference ?? (keepsPreviousOrder ? index : (ordinal ?? -1))
          ] ??
          (candidates.length === 1 ? candidates[0] : undefined) ??
          historySelection)
        : undefined;
      const options = fillMissingOptions(
        groundedPhoneOptions(
          clauseFor(index),
          target,
          Boolean(lookup),
          Boolean(lookup?.suggested)
        ),
        groundedPhoneOptions(shared, target)
      );
      const pick = lookup?.suggested;
      const suggested =
        pick &&
        referencedConfiguration(text) &&
        !/(?:[.!?;,]|\b(?:what|which)\b).*\b(?:storage|capacity|size|options|versions|variants)\b/iu.test(
          text
        ) &&
        !/\b(?:sizes|capacities|storage options|storage variants|(?:more|less|larger|smaller|other|different|any|all)\s+(?:storage|capacity|size|options))\b/iu.test(
          text
        ) &&
        !options.cleared?.includes('storage') &&
        (!target.storage.length ||
          (previousTarget?.storage.length === target.storage.length &&
            target.storage.every((size) =>
              previousTarget.storage.includes(size)
            ) &&
            previousTarget.storage.includes(pick.storage[0])) ||
          (target.storage.length === 1 &&
            target.storage[0] === pick.storage[0]))
          ? pick
          : undefined;
      const storage = targetFields.storage.safeParse(
        options.cleared?.includes('storage')
          ? []
          : [
              ...new Set(
                options.storage.length
                  ? options.storage
                  : (suggested?.storage ?? previousTarget?.storage)
              ),
            ]
      );
      const colors = targetFields.colors.safeParse(
        options.cleared?.includes('colors')
          ? []
          : [
              ...new Set(
                options.colors.length ? options.colors : previousTarget?.colors
              ),
            ]
      );
      const conditions = options.cleared?.includes('conditions')
        ? []
        : (options.conditions.length
            ? options.conditions
            : ((suggested &&
              !/\bconditions?\b/iu.test(latest) &&
              (!target.conditions.length ||
                suggested.conditions.every((c) =>
                  target.conditions.some((t) => t === c)
                ))
                ? suggested.conditions
                : previousTarget?.conditions) ?? [])
          ).filter(isCondition);
      return {
        ...target,
        storage: storage.data ?? [],
        colors: colors.data ?? [],
        conditions,
        ...(!storage.success || !colors.success
          ? { unverifiedRequirements: true }
          : {}),
      };
    }),
  });
  return grounded.success ? grounded.data : null;
}
