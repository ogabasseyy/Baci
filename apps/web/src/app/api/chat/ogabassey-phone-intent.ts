import { storefrontChatCardContext } from '@baci/shared/storefront';
import {
  ACCESSORY_SIGNAL,
  LAPTOP_SIGNAL,
  nonCatalogRequest,
  normalizeCatalogModelPunctuation,
  TABLET_SIGNAL,
} from './fast-catalog-language';
import { isIndependentTopic } from './ogabassey-commerce-context';
import { parsePhoneOptions } from './ogabassey-phone-options';

type Message = { role: 'user' | 'assistant' | 'system'; content: string };

const MODEL =
  /\b(?:iphone\s*(?:\d{1,2}(?:e\b)?|se|xr|xs|x)\b(?:[ -]+(?:pro\s+max|pro|max|plus|mini|air|\d+(?:st|nd|rd|th)\s+gen)\b)?|(?:samsung\s+)?galaxy\s*(?:[samf]\s*\d{1,2}s?|z\s*(?:fold|flip)\s*\d{1,2})\b(?:[ -]+(?:ultra|plus|fe|edge|lite)\b|\+)?|samsung\s+[samf]\s*\d{1,2}s?\b(?:[ -]+(?:ultra|plus|fe|edge|lite)\b|\+)?|s\d{2}[ -]+(?:ultra|plus|fe|edge)\b|(?:google\s+)?pixel\s*\d{1,2}(?:a\b)?\b(?:[ -]+(?:pro\s+(?:xl|fold)|pro|xl|fold)\b)?)/gi;

// Require a recognisable phone family and model number for these brands.
const LOCAL_MODEL =
  /\b(?:(?:tecno\s+)?(?:camon|spark|pova|phantom\s+[vx])\s*\d{1,3}[a-z]?|(?:infinix\s+)(?:note|hot|smart|zero|gt)\s*\d{1,3}[a-z]?|(?:xiaomi\s+)?(?:redmi(?:\s+note)?\s*\d{1,3}[a-z]?|poco\s*[cfmx]\s*\d{1,3}[a-z]?)|(?:realme|itel)\s+[acgpnst]\s*\d{1,3}[a-z]?)\b(?:[ -]+(?:pro[ -]+plus|ultra|pro|max|plus|lite|premier)\b)?\+?(?:[ -]+[45]g\b)?/gi;

function canonicalModel(value: string): string {
  return value
    .toLowerCase()
    .replace(/\b(?:google|samsung|xiaomi)\s+/g, '')
    .replace(/^(?=camon|spark|pova|phantom)/, 'tecno ')
    .replace(/^(?!galaxy|iphone|pixel)(?=[samf]\s*\d)/, 'galaxy ')
    .replace(/\+/g, ' plus')
    .replace(/\b(iphone|pixel|galaxy|fold|flip)\s*(?=\d)/g, '$1 ')
    .replace(/\b([samf])\s+(?=\d)/g, '$1')
    .replace(/[ -]+/g, ' ')
    .trim();
}

function phoneMentions(text: string) {
  const normalized = normalizeCatalogModelPunctuation(text);
  return [...normalized.matchAll(MODEL), ...normalized.matchAll(LOCAL_MODEL)]
    .sort((left, right) => left.index - right.index)
    .map((match) => ({
      model: canonicalModel(match[0]),
      start: match.index,
      end: match.index + match[0].length,
    }));
}

export function namedPhones(text: string): string[] {
  return [...new Set(phoneMentions(text).map(({ model }) => model))];
}

const COMPARE =
  /\b(?:compare|comparison|versus|vs\.?|better|cheaper|difference|between|over|both)\b/i;
const BUDGET_REFINEMENT =
  /\b(?:under|below|within|up to|at most|afford|budget)\b/i;
const REFERENCE =
  /\b(?:that|this|it|those|them|ones?|first|second|former|latter|both)\b/i;
const DETAIL =
  /\b(?:how much|price|cost|stock|available|availability|storage|options|colou?rs?|condition|used|new|open.box|buy|specs?|camera|battery|gaming|performance|display|better|cheaper|recommend|should i get|details|photos?|pictures?|(?:\d+\s*[gt]b))\b/i;
const COURTESY = /^(?:thanks|thank you|okay|ok|great|cool)[.!\s]*$/i;
const UNSUPPORTED_REFINEMENT =
  /\b(?:dual.sim|single.sim|e.?sim|unlocked|wi.?fi.only|exclude|except|without|not|refurbished)\b/i;
function displayedPhoneAt(
  message: Message | undefined,
  position: number | undefined
): { model: string; name: string } | undefined {
  if (message?.role !== 'assistant') return undefined;
  const { prefix, maxMessageLength } = storefrontChatCardContext;
  const marker = message.content.lastIndexOf(prefix);
  if (marker < 0 || message.content.length > maxMessageLength) return undefined;
  try {
    const groups: unknown = JSON.parse(
      message.content.slice(marker + prefix.length)
    );
    if (!Array.isArray(groups)) return undefined;
    const cards = groups.flat();
    const card =
      position === undefined
        ? cards.length === 1
          ? cards[0]
          : null
        : cards.at(position);
    if (!card || typeof card.name !== 'string') return undefined;
    const name = card.name.slice(0, 200);
    const models = namedPhones(name);
    return models.length === 1 ? { model: models[0], name } : undefined;
  } catch {
    return undefined;
  }
}

export function resolvePhoneIntent(messages: Message[]) {
  if (messages.at(-1)?.role !== 'user') return null;
  const turns = messages
    .filter((message) => message.role === 'user')
    .slice(-12);
  const latest = normalizeCatalogModelPunctuation(
    turns.at(-1)?.content.trim() ?? ''
  );
  const mentions = phoneMentions(latest);
  const models = [...new Set(mentions.map(({ model }) => model))];
  const ordinal = /\b(?:first|former)\b/i.test(latest)
    ? 0
    : /\b(?:second|latter)\b/i.test(latest)
      ? 1
      : undefined;
  const displayedPhone =
    !models.length && REFERENCE.test(latest)
      ? displayedPhoneAt(messages.at(-2), ordinal)
      : undefined;
  if (displayedPhone) models.push(displayedPhone.model);
  if (
    nonCatalogRequest.test(latest) ||
    ACCESSORY_SIGNAL.test(latest) ||
    LAPTOP_SIGNAL.test(latest) ||
    TABLET_SIGNAL.test(latest) ||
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
  const refinements = parsePhoneOptions(latest);
  const referencesPhone =
    DETAIL.test(latest) ||
    budgetRefinement ||
    compare ||
    (/\b(?:have|carry|sell|show|see)\b/i.test(latest) &&
      REFERENCE.test(latest));
  if (!models.length && !referencesPhone) return null;
  if (
    !models.length &&
    /\b(?:phones|iphones|smartphones|pixel phones|samsung phones)\b/i.test(
      latest
    ) &&
    !REFERENCE.test(latest)
  )
    return null;

  let previous: string[] = [];
  let inherited = parsePhoneOptions(displayedPhone?.name ?? '');
  const comparisonWithReference =
    compare &&
    models.length === 1 &&
    /\b(?:than|to|with|vs\.?|versus|over)\s+(?:it|that|this|the first|the second)\b/i.test(
      latest
    );
  if (!models.length || comparisonWithReference) {
    let ordinal: 0 | 1 | undefined;
    for (const prior of turns.slice(0, -1).reverse()) {
      if (
        ACCESSORY_SIGNAL.test(prior.content) ||
        LAPTOP_SIGNAL.test(prior.content) ||
        TABLET_SIGNAL.test(prior.content)
      )
        return null;
      if (
        isIndependentTopic(prior.content) ||
        nonCatalogRequest.test(prior.content)
      )
        break;
      if (COURTESY.test(prior.content.trim())) continue;
      const named = namedPhones(prior.content);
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
      if (ordinal === undefined && !named.length) {
        if (/\b(?:first|former)\b/i.test(prior.content)) ordinal = 0;
        else if (/\b(?:second|latter)\b/i.test(prior.content)) ordinal = 1;
      }
      const priorOptions = parsePhoneOptions(prior.content);
      inherited = {
        storage: inherited.storage.length
          ? inherited.storage
          : priorOptions.storage,
        colors: inherited.colors.length
          ? inherited.colors
          : priorOptions.colors,
        conditions: inherited.conditions.length
          ? inherited.conditions
          : priorOptions.conditions,
      };
      if (named.length) {
        previous =
          named.length === 2 && ordinal !== undefined
            ? named.slice(ordinal, ordinal + 1)
            : named;
        break;
      }
    }
  }

  let targets = models;
  if (comparisonWithReference && previous.length === 1) {
    targets = [...new Set([...previous, ...models])];
  } else if (!models.length && previous.length === 1) {
    targets = previous;
  } else if (!models.length && previous.length > 1) {
    if (/\b(?:first|former)\b/i.test(latest)) targets = previous.slice(0, 1);
    else if (/\b(?:second|latter)\b/i.test(latest))
      targets = previous.slice(1, 2);
    else if (compare || /\b(?:both|them|those|which)\b/i.test(latest))
      targets = previous;
  }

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
      ? {
          storage: refinements.storage.length
            ? refinements.storage
            : inherited.storage,
          colors: refinements.colors.length
            ? refinements.colors
            : inherited.colors,
          conditions: refinements.conditions.length
            ? refinements.conditions
            : inherited.conditions,
        }
      : refinements;
  return {
    latest,
    targets,
    selectionFor(model: string) {
      if (
        mentions.length !== 2 ||
        models.length !== 2 ||
        /\b(?:both|each)\b/i.test(latest)
      )
        return selection;
      const [first, second] = mentions;
      const between = latest.slice(first.end, second.start);
      const separator =
        /\b(?:vs\.?|versus|against)\b/i.exec(between) ??
        /\b(?:and|or|with|to)\b|,/i.exec(between);
      const boundary = separator ? first.end + separator.index : second.start;
      return parsePhoneOptions(
        model === first.model
          ? latest.slice(0, boundary)
          : latest.slice(boundary)
      );
    },
    unsupportedSelection: UNSUPPORTED_REFINEMENT.test(latest),
    compareWithMissingReference:
      comparisonWithReference && targets.length === 1,
  };
}
