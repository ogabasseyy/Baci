import { normalizeCatalogModelPunctuation } from '@/app/api/chat/fast-catalog-language';
import { getMixedPhoneComparisonClauses } from '@/app/api/chat/get-mixed-phone-comparison-clauses';
import { getOgabasseyComparisonClause } from '@/app/api/chat/get-ogabassey-comparison-clause';
import { getOgabasseyPhoneSpecTopic } from '@/app/api/chat/get-ogabassey-phone-spec-topic';
import { getReferencedPhoneComparisonClauses } from '@/app/api/chat/get-referenced-phone-comparison-clauses';
import { hasRequestedPhoneFinish } from '@/app/api/chat/has-requested-phone-finish';
import { hasSharedPhoneComparisonOptions } from '@/app/api/chat/has-shared-phone-comparison-options';
import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';
import type { resolvePhoneIntent } from '@/app/api/chat/ogabassey-phone-intent';
import { parsePhoneOptions } from '@/app/api/chat/ogabassey-phone-options';
import { parseRequestedPhoneOptions } from '@/app/api/chat/parse-requested-phone-options';
import {
  type ShoppingPlan,
  shoppingPlanSchema,
} from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { phoneOptionWords } from './phone-option-words';
import { phoneShoppingSpecTopics } from './phone-shopping-spec-topics';
import { readPhoneOptionEvidence } from './read-phone-option-evidence';
import { referencesPreviousComparison } from './references-previous-comparison';

const FIRST =
  /\b(?:the first|first (?:one|phone|model|option)|former|first(?=[\s.?!]*$))\b/i;
const SECOND =
  /\b(?:the second|second (?:one|phone|model|option)|latter|second(?=[\s.?!]*$))\b/i;
const SINGULAR_REFERENCE = /\b(?:it|its|that one|this one)\b/i;
const targetFields = shoppingPlanSchema.shape.targets.element.shape;
type Condition = ShoppingPlan['targets'][number]['conditions'][number];

function isCondition(condition: string): condition is Condition {
  return (
    condition === 'new' || condition === 'used' || condition === 'open_box'
  );
}

function exactModel(text: string) {
  const matches = matchOgabasseyPhoneModels(text);
  const [match] = matches;
  return matches.length === 1 && match?.start === 0 && match.end === text.length
    ? match.model
    : undefined;
}

function groundedColors(text: string, parsed: string[], proposed: string[]) {
  const clause = phoneOptionWords(text);
  const explicit = proposed.filter((color) => {
    const phrase = phoneOptionWords(color);
    const recognized = parsePhoneOptions(color).colors.includes(color);
    return (
      phrase.trim() &&
      clause.includes(phrase) &&
      (parsed.includes(color) ||
        (!recognized && hasRequestedPhoneFinish(text, color)))
    );
  });
  // Do not turn a word inside a full finish into an alternative finish.
  const remaining = explicit.reduce(
    (unmatched, color) => unmatched.replaceAll(phoneOptionWords(color), ' '),
    clause
  );
  return [
    ...parsed.filter((color) => remaining.includes(phoneOptionWords(color))),
    ...explicit,
  ];
}

export function groundPhoneShoppingPlan({
  latest,
  plan,
  prior,
  historyIntent,
}: {
  latest: string;
  plan: ShoppingPlan;
  prior?: ShoppingState;
  historyIntent?: Pick<
    NonNullable<ReturnType<typeof resolvePhoneIntent>>,
    'targets' | 'selectionFor'
  >;
}): ShoppingPlan | null {
  const text = normalizeCatalogModelPunctuation(latest);
  const topic = getOgabasseyPhoneSpecTopic(text);
  if (topic === null) return null;
  const named = matchOgabasseyPhoneModels(text);
  if (plan.intent === 'other') return plan;
  if (plan.intent === 'clarify') return named.length ? null : plan;
  if (plan.intent === 'compare' && plan.targets.length !== 2) return null;
  const previous = prior?.targets ?? [];
  const models = plan.targets.map(({ model }) => exactModel(model));
  const first = FIRST.exec(text);
  const second = SECOND.exec(text);
  const ordinal = first && !second ? 0 : second && !first ? 1 : undefined;
  const referenceClauses =
    named.length === 1 && models.length === 2
      ? getReferencedPhoneComparisonClauses(text)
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

  const shared = hasSharedPhoneComparisonOptions(text);
  const namedPeer =
    priorPair && named.length === 1 ? named[0].model : undefined;
  const mixed = namedPeer
    ? getMixedPhoneComparisonClauses(text, named[0], models)
    : undefined;
  const sameModelPair =
    namedPeer && models.every((model) => model === namedPeer);
  function clauseFor(index: number) {
    if (expandedModels && referenceClauses && !shared)
      return referenceClauses[index];
    if (mixed) return mixed[index];
    if (named.length === 2 && !shared)
      return getOgabasseyComparisonClause(text, named, index);
    if (namedPeer && namedPeer !== models[index] && !shared) return '';
    if ((named.length && !sameModelPair) || models.length !== 2) return text;
    if (first && second) {
      const mention = index === 0 ? first : second;
      const other = index === 0 ? second : first;
      return text.slice(
        mention.index,
        mention.index < other.index ? other.index : undefined
      );
    }
    return ordinal !== undefined && index !== ordinal ? '' : text;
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
      const allowPrior =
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
      const clause = clauseFor(index);
      const options = parseRequestedPhoneOptions(clause);
      const evidenced = readPhoneOptionEvidence(clause, target);
      const requestedColors = groundedColors(
        clause,
        options.colors,
        target.colors
      );
      const explicitStorage = options.storage.length
        ? options.storage
        : evidenced.storage;
      const explicitColors = requestedColors.length
        ? requestedColors
        : evidenced.colors;
      const explicitConditions = options.conditions.length
        ? options.conditions
        : evidenced.conditions;
      const storage = targetFields.storage.safeParse(
        options.cleared?.includes('storage')
          ? []
          : [
              ...new Set(
                explicitStorage.length
                  ? explicitStorage
                  : previousTarget?.storage
              ),
            ]
      );
      const colors = targetFields.colors.safeParse(
        options.cleared?.includes('colors')
          ? []
          : [
              ...new Set(
                explicitColors.length ? explicitColors : previousTarget?.colors
              ),
            ]
      );
      const conditions = options.cleared?.includes('conditions')
        ? []
        : (explicitConditions.length
            ? explicitConditions
            : (previousTarget?.conditions ?? [])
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
