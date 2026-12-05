import type { OgabasseyChatTurn } from './classify-ogabassey-chat-turn';
import { analyzeFastCatalogBudget } from './fast-catalog-budget';
import {
  ACCESSORY_SIGNAL,
  LAPTOP_SIGNAL,
  nonCatalogRequest,
  normalizeCatalogModelPunctuation,
  TABLET_SIGNAL,
} from './fast-catalog-language';
import { fillMissingOptions } from './fill-ogabassey-phone-options';
import { findOgabasseyDisplayedPhone } from './find-ogabassey-displayed-phone';
import { isStandaloneNairaBudget } from './get-fast-catalog-budget-cues';
import { getOgabasseyComparisonOptions } from './get-ogabassey-comparison-options';
import { getOgabasseyPhoneSpecTopic } from './get-ogabassey-phone-spec-topic';
import { getReferencedPhoneComparisonClauses } from './get-referenced-phone-comparison-clauses';
import { hasSharedPhoneComparisonOptions } from './has-shared-phone-comparison-options';
import { hasUnsupportedPhoneSelection } from './has-unsupported-phone-selection';
import { isIndependentTopic } from './is-ogabassey-independent-topic';
import { isUnrelatedPhoneDetailQuestion } from './is-unrelated-phone-detail-question';
import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';
import {
  parsePhoneOptions,
  parseRequestedPhoneOptions,
} from './ogabassey-phone-options';
import { shouldDeferPhoneIntent } from './should-defer-phone-intent';

const COMPARE =
  /\b(?:compare|comparison|versus|vs\.?|better|cheaper|difference|between|over|both)\b/i;
const MULTIPLE_REFERENTS = /\b(?:both|them|those|which|either)\b/i;
const BUDGET_REFINEMENT =
  /\b(?:under|below|within|up to|at most|afford|budget)\b/i;
const REFERENCE =
  /\b(?:that|this|it|those|them|ones?|first|second|former|latter|both)\b/i;
const DETAIL =
  /\b(?:how much|price|cost|stock|available|availability|storage|capacit(?:y|ies)|options|colou?rs?|condition|used(?!\s+as\b(?![ -]is\b))|new|open.box|buy|specs?|camera|battery|gaming|performance|display|better|cheaper|recommend|should i get|details|photos?|pictures?|(?:\d+\s*[gt]b))\b/i;
const CATALOG_LOOKUP =
  /\b(?:do you (?:have|carry|sell|stock)|looking for|can i (?:get|buy)|show(?:\s+me)?|find me)\b/i;
const COMPARISON_OPERAND =
  /\b(?:vs\.?|versus|against|than)\b|\b(?:and|or|with|to)\s+(?=[^.!?]{0,45}\d|(?:the\s+)?(?:pro(?:\s+max)?|ultra|max|plus|mini|air|edge|lite|fe|base\s+model)\b)/i;
const COURTESY = /^(?:thanks|thank you|okay|ok|great|cool)[.!\s]*$/i;
const FIRST_ORDINAL = /\b(?:first|former)\b/i;
const SECOND_ORDINAL = /\b(?:second|latter)\b/i;

type Options = ReturnType<typeof parsePhoneOptions>;
function hasOptions(options: Options) {
  return (
    options.storage.length ||
    options.colors.length ||
    options.conditions.length ||
    options.cleared?.length
  );
}

export function phoneOrdinal(text: string) {
  const first = FIRST_ORDINAL.test(text);
  const second = SECOND_ORDINAL.test(text);
  if (first !== second) return first ? 0 : 1;
}

export function resolvePhoneIntent(messages: OgabasseyChatTurn[]) {
  if (messages.at(-1)?.role !== 'user') return null;
  const turns = messages
    .filter((message) => message.role === 'user')
    .slice(-12);
  const latest = normalizeCatalogModelPunctuation(
    turns.at(-1)?.content.trim() ?? ''
  );
  const mentions = matchOgabasseyPhoneModels(latest);
  const ordinal = phoneOrdinal(latest);
  const bothOrdinals =
    FIRST_ORDINAL.test(latest) && SECOND_ORDINAL.test(latest);
  if (shouldDeferPhoneIntent(latest, mentions.length > 0)) return null;
  const standaloneBudget = isStandaloneNairaBudget(latest);
  const budgetRefinement =
    standaloneBudget ||
    BUDGET_REFINEMENT.test(latest) ||
    (/\bcover\b/i.test(latest) && analyzeFastCatalogBudget(latest).hasBudget);
  const compare =
    COMPARE.test(latest) ||
    (budgetRefinement && /\b(?:which|either)\b/i.test(latest));
  if (compare && mentions.length > 2) return null;
  const namedModels = mentions.map(({ model }) => model);
  const models =
    compare && mentions.length === 2 ? namedModels : [...new Set(namedModels)];
  const topic = getOgabasseyPhoneSpecTopic(latest);
  if (topic === null) return null;
  const comparisonClauses =
    compare && models.length === 1
      ? getReferencedPhoneComparisonClauses(latest)
      : undefined;
  const comparisonWithReference = Boolean(comparisonClauses);
  if (
    compare &&
    models.length === 1 &&
    !comparisonWithReference &&
    COMPARISON_OPERAND.test(latest)
  )
    return null;
  const cardReference =
    REFERENCE.test(latest) ||
    (DETAIL.test(latest) && /^(?:(?:what|how)\s+about|and)\b/i.test(latest));
  const displayed =
    !bothOrdinals &&
    (!models.length || comparisonWithReference) &&
    cardReference
      ? findOgabasseyDisplayedPhone(messages, ordinal, (text) =>
          COURTESY.test(text.trim())
        )
      : undefined;
  const displayedPhone = displayed === 'multiple' ? undefined : displayed;
  if (displayedPhone && !models.length) models.push(displayedPhone.model);
  const refinements = parseRequestedPhoneOptions(latest);
  const referencesPhone =
    DETAIL.test(latest) ||
    CATALOG_LOOKUP.test(latest) ||
    Boolean(topic) ||
    budgetRefinement ||
    compare ||
    (/\b(?:have|carry|sell|show|see)\b/i.test(latest) &&
      REFERENCE.test(latest));
  const [firstMention] = mentions;
  const bareModel =
    mentions.length === 1 &&
    /^(?:apple\s+)?$/i.test(latest.slice(0, firstMention.start)) &&
    /^(?:\s+please)?[\s.!?]*$/i.test(latest.slice(firstMention.end));
  if (!referencesPhone && !bareModel) return null;
  if (
    !models.length &&
    /\b(?:phones|iphones|smartphones|pixel phones|samsung phones)\b/i.test(
      latest
    ) &&
    !REFERENCE.test(latest)
  )
    return null;
  let previous = displayedPhone ? [displayedPhone.model] : [];
  const inheritedRequests: string[] = [];
  let inherited = parsePhoneOptions(displayedPhone?.name ?? '');
  let previousComparison: Options[] = [];
  if (!models.length || comparisonWithReference || displayedPhone) {
    let priorOrdinal = ordinal;
    let pending = parsePhoneOptions('');
    for (const prior of turns.slice(0, -1).reverse()) {
      if (
        ACCESSORY_SIGNAL.test(prior.content) ||
        LAPTOP_SIGNAL.test(prior.content) ||
        TABLET_SIGNAL.test(prior.content)
      ) {
        if (displayedPhone) break;
        return null;
      }
      if (
        isIndependentTopic(prior.content) ||
        nonCatalogRequest.test(
          prior.content.replace(
            /\bwarrant(?:y|ies)(?:\s+polic(?:y|ies))?\b/gi,
            ''
          )
        )
      )
        break;
      if (COURTESY.test(prior.content.trim())) continue;
      const priorText = normalizeCatalogModelPunctuation(prior.content);
      const priorMentions = matchOgabasseyPhoneModels(priorText);
      const priorModels = priorMentions.map(({ model }) => model);
      const hadComparison =
        priorModels.length === 2 &&
        (priorModels[0] !== priorModels[1] || COMPARE.test(priorText));
      const named = hadComparison ? priorModels : [...new Set(priorModels)];
      if (!named.length && isUnrelatedPhoneDetailQuestion(priorText)) break;
      if (
        !named.length &&
        !REFERENCE.test(prior.content) &&
        !DETAIL.test(prior.content) &&
        !BUDGET_REFINEMENT.test(prior.content)
      )
        break;
      if (
        !named.length &&
        /\b(?:phones|iphones|smartphones)\b/i.test(prior.content) &&
        !REFERENCE.test(prior.content)
      )
        break;
      if (!named.length) {
        const reference = phoneOrdinal(prior.content);
        if (bothOrdinals && reference !== undefined) continue;
        if (
          priorOrdinal !== undefined &&
          reference !== undefined &&
          reference !== priorOrdinal
        ) {
          pending = parsePhoneOptions('');
          inheritedRequests.length = 0;
          continue;
        }
        priorOrdinal ??= reference;
        pending = fillMissingOptions(
          pending,
          parseRequestedPhoneOptions(priorText)
        );
        inheritedRequests.push(priorText);
        continue;
      }
      if (displayedPhone && !named.includes(displayedPhone.model)) break;
      inheritedRequests.unshift(priorText);
      if (hadComparison) {
        previousComparison = priorModels.map((_, index) => {
          const options = getOgabasseyComparisonOptions(
            priorText,
            priorMentions,
            index
          );
          return priorOrdinal === undefined
            ? fillMissingOptions(pending, options)
            : options;
        });
        if (
          !mentions.length &&
          priorOrdinal === undefined &&
          (standaloneBudget || MULTIPLE_REFERENTS.test(latest))
        ) {
          previous = named;
          models.length = 0;
          break;
        }
      }
      const displayedIndex =
        displayedPhone && named.indexOf(displayedPhone.model);
      const selectedIndex =
        displayedPhone && named[priorOrdinal ?? -1] !== displayedPhone.model
          ? displayedIndex
          : priorOrdinal;
      const selectedName =
        displayedPhone?.model ??
        (named.length === 2 && selectedIndex !== undefined
          ? named[selectedIndex]
          : undefined);
      const priorOptions = hadComparison
        ? selectedName &&
          selectedIndex !== undefined &&
          (!displayedPhone ||
            priorOrdinal !== undefined ||
            named[0] !== named[1])
          ? previousComparison[selectedIndex]
          : inherited
        : parseRequestedPhoneOptions(priorText);
      inherited = fillMissingOptions(
        pending,
        fillMissingOptions(priorOptions ?? inherited, inherited)
      );
      previous = selectedName ? [selectedName] : named;
      break;
    }
  }
  let targets = models;
  if (comparisonWithReference && previous.length === 1) {
    targets = [...previous, ...models];
  } else if (!models.length && previous.length === 1) {
    targets = previous;
  } else if (!models.length && previous.length > 1) {
    if (ordinal === 0) targets = previous.slice(0, 1);
    else if (ordinal === 1) targets = previous.slice(1, 2);
    else if (standaloneBudget || compare || MULTIPLE_REFERENTS.test(latest))
      targets = previous;
  }
  if (
    !targets.length &&
    displayed === 'multiple' &&
    (compare || MULTIPLE_REFERENTS.test(latest))
  )
    return null;
  if (
    targets.length > 2 ||
    (!targets.length &&
      !previous.length &&
      !/\b(?:that|this|it|one)\b/i.test(latest))
  )
    return null;
  const selection =
    targets.length === 1
      ? fillMissingOptions(refinements, inherited)
      : refinements;
  return {
    latest,
    inheritedRequests,
    targets,
    topic,
    selectionFor(model: string, index = targets.indexOf(model)) {
      const shared = hasSharedPhoneComparisonOptions(latest);
      if (comparisonClauses && targets.length === 2) {
        const isNamed = index === 1;
        const options = parseRequestedPhoneOptions(comparisonClauses[index]);
        if (shared && !hasOptions(options)) return selection;
        return isNamed ? options : fillMissingOptions(options, inherited);
      }
      if (!models.length && targets.length === 2 && previousComparison[index]) {
        return fillMissingOptions(selection, previousComparison[index]);
      }
      if (mentions.length !== 2 || models.length !== 2) return selection;
      const options = getOgabasseyComparisonOptions(latest, mentions, index);
      return shared && !hasOptions(options) ? selection : options;
    },
    unsupportedSelection: hasUnsupportedPhoneSelection(latest, topic),
    compareWithMissingReference:
      comparisonWithReference && targets.length === 1,
  };
}
