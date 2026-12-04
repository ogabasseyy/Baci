import type { OgabasseyChatTurn } from './classify-ogabassey-chat-turn';
import {
  ACCESSORY_SIGNAL,
  hasUnsupportedStockRequest,
  LAPTOP_SIGNAL,
  nonCatalogRequest,
  normalizeCatalogModelPunctuation,
  TABLET_SIGNAL,
} from './fast-catalog-language';
import { fillMissingOptions } from './fill-ogabassey-phone-options';
import { findOgabasseyDisplayedPhone } from './find-ogabassey-displayed-phone';
import { getOgabasseyComparisonOptions } from './get-ogabassey-comparison-options';
import { getOgabasseyPhoneSpecTopic } from './get-ogabassey-phone-spec-topic';
import { hasExternalPhoneCapacity } from './has-external-phone-capacity';
import { hasUnsupportedPhoneSelection } from './has-unsupported-phone-selection';
import { isIndependentTopic } from './is-ogabassey-independent-topic';
import { isOgabasseyPhonePart } from './is-ogabassey-phone-part';
import { isUnrelatedPhonePriceQuestion } from './is-unrelated-phone-price-question';
import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';
import { parsePhoneOptions } from './ogabassey-phone-options';

const COMPARE =
  /\b(?:compare|comparison|versus|vs\.?|better|cheaper|difference|between|over|both)\b/i;
const MULTIPLE_REFERENTS = /\b(?:both|them|those|which|either)\b/i;
const BUDGET_REFINEMENT =
  /\b(?:under|below|within|up to|at most|afford|budget)\b/i;
const REFERENCE =
  /\b(?:that|this|it|those|them|ones?|first|second|former|latter|both)\b/i;
const DETAIL =
  /\b(?:how much|price|cost|stock|available|availability|storage|options|colou?rs?|condition|used(?!\s+as\b(?![ -]is\b))|new|open.box|buy|specs?|camera|battery|gaming|performance|display|better|cheaper|recommend|should i get|details|photos?|pictures?|(?:\d+\s*[gt]b))\b/i;
const CATALOG_LOOKUP =
  /\b(?:do you (?:have|carry|sell|stock)|looking for|can i (?:get|buy)|show me|find me)\b/i;
const COMPARISON_REFERENCE =
  /\b(?:(than|to|with|vs\.?|versus|over|against)\s+(?:it|that|this|the first|the second|former|latter)|(?:it|that|this|the first|the second|former|latter)(?:\s+one)?\s+(?:compare\s+)?(?:than|to|with|vs\.?|versus|over|against))\b/i;
const COMPARISON_OPERAND =
  /\b(?:vs\.?|versus|against|than)\b|\b(?:and|or|with|to)\s+(?=[^.!?]{0,45}\d|(?:the\s+)?(?:pro(?:\s+max)?|ultra|max|plus|mini|air|edge|lite|fe|base\s+model)\b)/i;
const COURTESY = /^(?:thanks|thank you|okay|ok|great|cool)[.!\s]*$/i;

type Options = ReturnType<typeof parsePhoneOptions>;
function hasOptions(options: Options) {
  return (
    options.storage.length || options.colors.length || options.conditions.length
  );
}

function phoneOrdinal(text: string) {
  if (/\b(?:first|former)\b/i.test(text)) return 0;
  if (/\b(?:second|latter)\b/i.test(text)) return 1;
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
  if (
    (!mentions.length && isUnrelatedPhonePriceQuestion(latest)) ||
    nonCatalogRequest.test(latest) ||
    ACCESSORY_SIGNAL.test(latest) ||
    LAPTOP_SIGNAL.test(latest) ||
    TABLET_SIGNAL.test(latest) ||
    isOgabasseyPhonePart(latest) ||
    /\bwhat(?:['’]s|\s+is)\s+new\b/i.test(latest) ||
    hasUnsupportedStockRequest(latest) ||
    hasExternalPhoneCapacity(latest) ||
    isIndependentTopic(latest) ||
    /\b(?:repair|broken|trade[ -]?in|swap|fix|sell my|vs\.?\s+(?:an?\s+)?(?:android|phones?))\b/i.test(
      latest
    )
  )
    return null;
  const budgetRefinement = BUDGET_REFINEMENT.test(latest);
  const compare =
    COMPARE.test(latest) ||
    (budgetRefinement && /\b(?:which|either)\b/i.test(latest));
  if (compare && mentions.length > 2) return null;
  const namedModels = mentions.map(({ model }) => model);
  const models =
    compare && mentions.length === 2 ? namedModels : [...new Set(namedModels)];
  const topic = getOgabasseyPhoneSpecTopic(latest);
  if (topic === null) return null;
  const comparisonReference =
    compare && models.length === 1 ? COMPARISON_REFERENCE.exec(latest) : null;
  const comparisonWithReference = comparisonReference !== null;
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
    (!models.length || comparisonWithReference) && cardReference
      ? findOgabasseyDisplayedPhone(messages, ordinal, (text) =>
          COURTESY.test(text.trim())
        )
      : undefined;
  const displayedPhone = displayed === 'multiple' ? undefined : displayed;
  if (displayedPhone && !models.length) models.push(displayedPhone.model);
  const refinements = parsePhoneOptions(latest);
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
      if (
        !named.length &&
        !REFERENCE.test(prior.content) &&
        (!DETAIL.test(prior.content) ||
          isUnrelatedPhonePriceQuestion(priorText)) &&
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
        pending = fillMissingOptions(pending, parsePhoneOptions(priorText));
        inheritedRequests.push(priorText);
        continue;
      }
      if (displayedPhone && !named.includes(displayedPhone.model)) break;
      inheritedRequests.unshift(priorText);
      if (hadComparison) {
        previousComparison = priorModels.map((_, index) =>
          getOgabasseyComparisonOptions(priorText, priorMentions, index)
        );
        if (
          !mentions.length &&
          priorOrdinal === undefined &&
          MULTIPLE_REFERENTS.test(latest)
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
        : parsePhoneOptions(priorText);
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
    else if (compare || MULTIPLE_REFERENTS.test(latest)) targets = previous;
  }
  if (
    !targets.length &&
    displayed === 'multiple' &&
    (compare || MULTIPLE_REFERENTS.test(latest))
  )
    return null;
  if (!targets.length && !previous.length && !REFERENCE.test(latest))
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
      const shared = /\b(?:both|each)\b/i.test(latest);
      if (comparisonReference && targets.length === 2) {
        const namedComesFirst = Boolean(comparisonReference[1]);
        const boundary = namedComesFirst
          ? comparisonReference.index
          : comparisonReference.index + comparisonReference[0].length;
        const isNamed = index === 1;
        const clause =
          isNamed === namedComesFirst
            ? latest.slice(0, boundary)
            : latest.slice(boundary);
        const options = parsePhoneOptions(clause);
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
