import { analyzeFastCatalogBudget } from '@/app/api/chat/fast-catalog-budget';
import { catalogSearchTerms } from '@/app/api/chat/fast-catalog-intent';
import {
  hasCatalogProductCue,
  resolveCatalogCategory,
} from '@/app/api/chat/fast-catalog-language';
import {
  getPhoneLookupSubject,
  merchantLookupSubject,
} from '@/app/api/chat/get-phone-lookup-subject';
import { COMPARISON_REQUEST } from '@/app/api/chat/get-referenced-phone-comparison-clauses';
import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';
import { parsePhoneOptions } from '@/app/api/chat/ogabassey-phone-options';
import { omitPhoneConditions } from '@/app/api/chat/omit-phone-options';
import { ekaettePhoneOptionPatterns } from '@/config/ekaette-phone-option-patterns';
import { expandVerifiedFamily } from './verifies-family-suffix';

// Only connector identifiers can be proposed. Matching a word in a message
// is never sufficient to give a planner ownership of an attribute.
const connectorFinish = new RegExp(
  `^(?:${ekaettePhoneOptionPatterns.color.source})$`,
  'iu'
);
export const validFinish = (value: string) => connectorFinish.test(value);
export const capacity = (n: number) =>
  [16, 32, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384].includes(n);

// A model must occupy a catalogue operand. Mere occurrence anywhere in
// prose is insufficient. Keep the same connector normalization used by
// search, and never expose residual search terms to the provider.
function catalogueInput(text: string) {
  return text.normalize('NFKC').trim().replace(/\s+/gu, ' ');
}
export const categories = (
  ['phones', 'laptops', 'tablets', 'accessories', 'earbuds'] as const
).map((slug) => ({ slug }));
export type CatalogFamily = (typeof categories)[number]['slug'];
function optionTerm(part: string) {
  return (
    !part ||
    validFinish(part) ||
    part === 'used' ||
    part === 'new' ||
    capacityToken(part)
  );
}
export function optionTerms(text: string) {
  const terms = catalogSearchTerms(omitPhoneConditions(text))
    .toLowerCase()
    .replace(ekaettePhoneOptionPatterns.color, ' ')
    .replace(/\b(\d+)\s+(gb|tb)\b/gu, '$1$2');
  return terms
    .split(/\s+/u)
    .every(
      (part) =>
        optionTerm(part) || ['or', 'vs', 'versus', 'against'].includes(part)
    );
}
function productSpans(text: string) {
  const input = expandVerifiedFamily(catalogueInput(text));
  const detected = matchOgabasseyPhoneModels(input);
  const result: typeof detected = [];
  for (const match of detected) {
    const { start, end } = match;
    if (
      !/^([\s(]|$)/u.test(input[start - 1] ?? '') ||
      !/^[\s),.!?]*$/u.test(input[end] ?? '')
    )
      continue;
    const previous = result.at(-1)?.end ?? 0;
    const prefix = input.slice(previous, start);
    // In a two-operand comparison the operator is independent of
    // each device's local modifiers. Account for the entire remainder.
    const operand =
      detected.length === 2 &&
      previous === 0 &&
      optionTerms(input.slice(detected[0].end, detected[1].start))
        ? prefix.replace(COMPARISON_REQUEST, ' ')
        : prefix;
    if (!optionTerms(operand)) continue;
    result.push(match);
  }
  return { input, spans: result, overflow: detected.length > 2 };
}
export function ownedProducts(text: string, lookup?: boolean) {
  const { input, spans, overflow } = productSpans(text);
  // The device connector may consume an identifier only when it accounts
  // for the complete item being priced. Leave other names to the merchant,
  // including parts and services whose titles contain a compatible model.
  const subject = getPhoneLookupSubject(input);
  if (spans.length === 1 && (lookup ?? !!subject)) {
    const operand = subject?.value ?? input;
    if (!isCatalogueSelection(operand, true))
      return { input, spans: [], overflow, unboundModel: true };
  }
  // Independent statements do not qualify one another. In a mixed
  // turn only a complete catalogue operand can own an identifier.
  const statements = [
    ...new Intl.Segmenter('en', { granularity: 'sentence' }).segment(input),
  ];
  if (statements.length < 2 || overflow) return { input, spans, overflow };
  return {
    input,
    overflow,
    spans: spans.filter(({ start }) => {
      const statement = statements.find(
        (s) => start >= s.index && start < s.index + s.segment.length
      );
      return statement && isCatalogueSelection(statement.segment, true);
    }),
  };
}
// For an abstention require a complete catalogue expression. The presence
// of a product inside an otherwise unknown message gives it no authority.
export function isCatalogueSelection(text: string, requireModel = false) {
  const { input, spans } = productSpans(text);
  if (
    !spans.length &&
    (requireModel || !resolveCatalogCategory(input, categories))
  )
    return false;
  let rest = input;
  for (const { start, end } of spans.toReversed())
    rest = `${rest.slice(0, start)} ${rest.slice(end)}`;
  return optionTerms(
    spans.length === 2 ? rest.replace(COMPARISON_REQUEST, ' ') : rest
  );
}
// Recognize the unit before validating the value. Unsupported capacities
// must retain their operand position through comparison parsing.
function capacityToken(token: string) {
  return /^(?:\d{1,5}(?:\.\d+)?)(?:gb|tb)(?:-only)?$/iu.test(token);
}

type Condition = 'used' | 'new' | 'open_box';
// Keep the complete merchant-local query whenever a category alone
// would drop the requested product or the device it must fit.
export function needsMerchantSubject(
  category: string | undefined,
  text: string,
  currency: string
) {
  if (!category || category === 'accessories' || category === 'earbuds')
    return true;
  if (optionTerms(text)) return false;
  // Category-only questions can use the planner. Retain the local product
  // identity when the connector leaves a brand, model, or SKU in the operand.
  const terms = catalogSearchTerms(
    analyzeFastCatalogBudget(text, currency).searchText
  );
  return !!terms || !!merchantLookupSubject(text, currency);
}

export function emptyOptions(): {
  storage: number[];
  colors: string[];
  conditions: Condition[];
  clear?: ReturnType<typeof parsePhoneOptions>['cleared'];
} {
  return {
    storage: [] as number[],
    colors: [] as string[],
    conditions: [] as Condition[],
  };
}
export function validatedOptions(
  requested: Pick<
    ReturnType<typeof parsePhoneOptions>,
    'storage' | 'colors' | 'conditions' | 'cleared'
  >
) {
  const { storage, colors, conditions } = requested;
  if (
    !storage.every(capacity) ||
    !colors.every(validFinish) ||
    !conditions.every(
      (c): c is Condition => c === 'used' || c === 'new' || c === 'open_box'
    )
  )
    return null;
  const clear = requested.cleared;
  return { storage, colors, conditions, ...(clear?.length ? { clear } : {}) };
}

// Category modifiers belong to the catalogue operand, not to a later
// sentence. Delegate units, memory types and option semantics to the same
// connector as named models and saved references.
export function categoryOptions(input: string) {
  // A standalone unit-bearing value can be a correction. An untyped
  // word could equally be a personal identifier and has no owner.
  const scalar = catalogSearchTerms(
    input.replace(/\p{Extended_Pictographic}/gu, ' ')
  ).replace(/\b(\d+)\s+(gb|tb)\b/giu, '$1$2');
  if (capacityToken(scalar)) return validatedOptions(parsePhoneOptions(scalar));
  if (isCatalogueSelection(input))
    return validatedOptions(parsePhoneOptions(input));
  for (const { index, segment, isWordLike } of new Intl.Segmenter('en', {
    granularity: 'word',
  }).segment(input)) {
    if (!isWordLike || !hasCatalogProductCue(segment)) continue;
    // Use the same attachment rules as a reference to a displayed
    // product. Keep both sides of the subject, only in its own sentence.
    const sentence = new Intl.Segmenter('en', { granularity: 'sentence' })
      .segment(input)
      .containing(index);
    if (!sentence) return emptyOptions();
    const prefix = input.slice(sentence.index, index);
    const suffix = input.slice(
      index + segment.length,
      sentence.index + sentence.segment.length
    );
    const operand = `${optionTerms(prefix) ? prefix : ''}it${suffix}`;
    return validatedOptions(parsePhoneOptions(operand, true));
  }
  return emptyOptions();
}
