import { analyzeFastCatalogBudget } from '@/app/api/chat/fast-catalog-budget';
import {
  catalogSearchTerms,
  merchantSearchTerms,
} from '@/app/api/chat/fast-catalog-intent';
import {
  hasAccessorySignal,
  hasCatalogProductCue,
  resolveCatalogCategory,
  resolveWifiOnly,
} from '@/app/api/chat/fast-catalog-language';
import { getOgabasseyComparisonBudgets } from '@/app/api/chat/get-ogabassey-comparison-budgets';
import { getOgabasseyComparisonClause } from '@/app/api/chat/get-ogabassey-comparison-clause';
import { getOgabasseyComparisonOptions } from '@/app/api/chat/get-ogabassey-comparison-options';
import { merchantLookupSubject } from '@/app/api/chat/get-phone-lookup-subject';
import { isChoiceReference } from '@/app/api/chat/get-phone-option-attachment';
import {
  COMPARISON_REQUEST,
  getReferencedPhoneComparisonClauses,
} from '@/app/api/chat/get-referenced-phone-comparison-clauses';
import { hasNegatedPhoneSelection } from '@/app/api/chat/has-negated-phone-selection';
import { hasUnsupportedPhoneSelection } from '@/app/api/chat/has-unsupported-phone-selection';
import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';
import { parsePhoneOptions } from '@/app/api/chat/ogabassey-phone-options';
import { omitPhoneConditions } from '@/app/api/chat/omit-phone-options';
import { readPhoneStorageBounds } from '@/app/api/chat/read-phone-storage-bounds';
import { CLEAR_SHOPPING_BUDGET } from '@/config/clear-shopping-budget-pattern';
import { ekaettePhoneOptionPatterns } from '@/config/ekaette-phone-option-patterns';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import type { DecisionEvidence } from './advance-coaching';
import { budgetRemovalScope } from './preserve-shopping-budgets';
import type { Advice } from './private-interpretation';
import { spendingAnswer, verifiedBudget } from './read-shopping-amounts';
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
const categories = (
  ['phones', 'laptops', 'tablets', 'accessories', 'earbuds'] as const
).map((slug) => ({ slug }));
function optionTerm(part: string) {
  return (
    !part ||
    validFinish(part) ||
    part === 'used' ||
    part === 'new' ||
    capacityToken(part)
  );
}
function optionTerms(text: string) {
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
    const residual = catalogSearchTerms(prefix).toLowerCase();
    const pair =
      detected.length === 2 &&
      COMPARISON_REQUEST.exec(residual)?.[0] === residual &&
      optionTerms(input.slice(detected[0].end, detected[1].start));
    if (
      !optionTerms(prefix) &&
      !(
        pair &&
        previous === 0 &&
        residual.split(/\s+/u).filter((term) => !optionTerm(term)).length === 1
      )
    )
      continue;
    result.push(match);
  }
  return { input, spans: result, overflow: detected.length > 2 };
}
function ownedProducts(text: string) {
  const { input, spans, overflow } = productSpans(text);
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
function needsMerchantSubject(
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

function collectEvidence(
  text: string,
  currency: string,
  prior?: ShoppingState,
  proposal?: ShoppingState['budget'],
  advice?: Advice
) {
  const action = advice?.action;
  const amount = verifiedBudget(
    text,
    currency,
    prior?.coaching?.missingDecisionInput === 'budget'
  );
  // Bind only a contiguous product identifier and its typed options.
  // Unattached strings, even real finishes, are not option identifiers.
  const references =
    action === 'compare' &&
    advice?.subject &&
    prior &&
    matchOgabasseyPhoneModels(text).length === 1
      ? getReferencedPhoneComparisonClauses(text)
      : undefined;
  const namedClause = references?.[1].replace(COMPARISON_REQUEST, ' ') ?? text;
  const { input, spans: detected, overflow } = ownedProducts(namedClause);
  // A compatible device is a constraint on an accessory, never the item
  // being offered. The catalogue connector owns category resolution.
  const category =
    resolveCatalogCategory(text, categories)?.slug ??
    (hasAccessorySignal(text)
      ? 'accessories'
      : detected.length
        ? 'phones'
        : undefined);
  const requiresShortlist = category === 'phones' && overflow;
  const spans = category === 'phones' && !requiresShortlist ? detected : [];
  // The money field is owned by the same validated shopping request.
  // Never copy a bare or free-standing amount from another sentence.
  const pending = prior?.coaching?.missingDecisionInput === 'budget';
  // A semantic topic is never evidence of what a number measures.
  // Only the catalogue expression immediately owning the currency span,
  // or a standalone answer to a pending question, can disclose a limit.
  const limit = analyzeFastCatalogBudget(text, currency);
  const prefix =
    amount && limit.priceStart !== undefined
      ? text.slice(0, limit.priceStart).trim()
      : undefined;
  // The merchant's local search can own a price span even when the
  // device connector has no identifier for the requested item.
  const namedMerchandise = needsMerchantSubject(category, text, currency);
  const merchantSubject =
    prefix &&
    !spans.length &&
    (action === 'price' ||
      action === 'stock' ||
      (action === 'recommend' && namedMerchandise))
      ? action === 'recommend'
        ? merchantSearchTerms(prefix, currency)
        : merchantLookupSubject(prefix, currency)
      : null;
  // Unverified merchandise cannot establish a conversation budget.
  // Only the local lookup may use this bound for the very same operand.
  const offerLimit =
    merchantSubject &&
    Array.from(
      new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text)
    ).length === 1
      ? amount
      : undefined;
  const direct =
    prefix !== undefined &&
    (prefix
      ? isCatalogueSelection(prefix)
      : pending || isCatalogueSelection(text));
  const standalone = pending && amount && spendingAnswer(text, currency);
  // Only a primary planner sees prose and can independently confirm a
  // complex limit. It cannot authorize disclosure on this recovery turn.
  const confirmed =
    proposal &&
    amount &&
    proposal.amount === amount.amount &&
    proposal.currency === amount.currency &&
    Array.from(
      new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text)
    ).length === 1;
  // A reference binds to the saved merchant-currency ceiling, independently
  // of coaching. An unresolved replacement never revives an old amount.
  const inherited =
    limit.referencesPriorBudget &&
    !limit.hasBudget &&
    !limit.invalid &&
    !limit.ambiguousCurrency &&
    !limit.unsupportedCurrency &&
    prior?.budget?.currency === currency
      ? {
          ...prior.budget,
          exclusive:
            prior.budget.exclusive || limit.priorBudgetComparison === 'strict',
        }
      : undefined;
  const removal =
    prior &&
    !limit.price &&
    !limit.unsupportedCurrency &&
    !limit.ambiguousCurrency
      ? CLEAR_SHOPPING_BUDGET.exec(text)
      : null;
  const withdrawal = removal
    ? (budgetRemovalScope(text, removal) ?? ('all' as const))
    : undefined;
  // Use the catalogue's operand boundaries for money as well as options.
  // Keep the original order of an explicit model and a saved reference.
  const referenceFirst = references && text.startsWith(references[0]);
  const clauses =
    spans.length === 2
      ? [0, 1].map((i) => getOgabasseyComparisonClause(input, spans, i))
      : references && spans.length === 1
        ? referenceFirst
          ? references
          : references.toReversed()
        : undefined;
  const scoped =
    clauses && limit.hasBudget
      ? getOgabasseyComparisonBudgets(
          clauses,
          referenceFirst ? 0 : spans[0].end,
          currency
        )
      : undefined;
  const verified =
    clauses &&
    scoped?.every((price, i) => {
      if (!price) return true;
      const part = clauses[i];
      const span = analyzeFastCatalogBudget(part, currency);
      if (
        span.priceStart === undefined ||
        verifiedBudget(part, currency)?.amount !== price.amount
      )
        return false;
      const prefix = part
        .slice(0, span.priceStart)
        .replace(COMPARISON_REQUEST, ' ')
        .trim();
      if (references && i === (referenceFirst ? 0 : 1))
        return !!advice?.subject && isChoiceReference(prefix);
      return isCatalogueSelection(prefix, true);
    });
  const targetBudgets = verified
    ? scoped?.map((price) => (price ? { ...price, currency } : undefined))
    : undefined;
  const budget =
    withdrawal || scoped !== undefined
      ? undefined
      : direct || standalone || confirmed
        ? amount
        : inherited;
  const requiresBudgetClarification =
    !targetBudgets &&
    !withdrawal &&
    !budget &&
    (limit.hasBudget ||
      limit.invalid ||
      limit.ambiguousCurrency ||
      limit.unsupportedCurrency ||
      limit.referencesPriorBudget);
  const saved = !!(prior?.targets.length || prior?.displayed?.length);
  const unresolved =
    ((spans.length > 0 || saved) &&
      hasUnsupportedPhoneSelection(
        text,
        undefined,
        action === 'compare' || action === 'stock' || action === 'price'
          ? true
          : undefined
      )) ||
    readPhoneStorageBounds(text).size > 0 ||
    hasNegatedPhoneSelection(text);
  // Reject an incomplete projection as a unit. Dropping just one
  // unsupported value turns an exact request into a broader search.
  const selections =
    !unresolved && spans.length === 2
      ? spans.map(({ model }, index) => {
          const values = validatedOptions(
            getOgabasseyComparisonOptions(input, spans, index)
          );
          return values && { model, ...values };
        })
      : undefined;
  const attached = parsePhoneOptions(input, true);
  // The active decision can own a connector-recognized correction before
  // the shopper picks a model. Do not claim arbitrary free-standing names.
  const correction =
    !!prior?.coaching &&
    (!!attached.cleared?.length ||
      (attached.conditions.length > 0 && optionTerms(input)));
  const options =
    unresolved || selections
      ? emptyOptions()
      : spans.length || saved || correction
        ? validatedOptions(attached)
        : categoryOptions(input);
  const referenced =
    references && validatedOptions(parsePhoneOptions(references[0], true));
  const mixed =
    references && referenced && spans.length === 1
      ? {
          referenceFirst: text.startsWith(references[0]),
          options: referenced,
        }
      : undefined;
  const rejected =
    options === null || referenced === null || selections?.includes(null);
  return {
    budget,
    offerLimit,
    targetBudgets,
    mixed,
    withdrawal,
    requiresBudgetClarification,
    requiresShortlist,
    unresolved: requiresShortlist || unresolved || rejected,
    namedMerchandise,
    models: spans.map(({ model }) => model),
    category,
    selections: rejected
      ? undefined
      : selections?.filter((value) => value !== null),
    options: options ?? emptyOptions(),
  };
}

function emptyOptions(): {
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
function validatedOptions(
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
function categoryOptions(input: string) {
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
    const prefix = input.slice(0, index);
    if (!optionTerms(prefix)) return emptyOptions();
    return validatedOptions(
      parsePhoneOptions(input.slice(0, index + segment.length))
    );
  }
  return emptyOptions();
}

export function decisionEvidence(
  text: string,
  currency: string,
  prior?: ShoppingState,
  proposal?: ShoppingState['budget']
): DecisionEvidence {
  const { budget, options, category } = collectEvidence(
    text,
    currency,
    prior,
    proposal
  );
  const { storage, colors, conditions } = options;
  return { budget, options: { storage, colors, conditions }, category };
}

// Build a new object from scalar slots. Do not spread a message, planner
// output, or response from a merchant connector into a recovery request.
export function shoppingBrief(
  text: string,
  currency: string,
  advice?: Advice,
  prior?: ShoppingState
) {
  const {
    budget,
    offerLimit,
    targetBudgets,
    mixed,
    withdrawal,
    requiresBudgetClarification,
    options,
    models,
    selections,
    requiresShortlist,
    unresolved,
    category,
    namedMerchandise,
  } = collectEvidence(text, currency, prior, undefined, advice);
  return {
    wifiOnly: resolveWifiOnly(text).wifiOnly,
    category,
    namedMerchandise,
    action:
      advice?.action ??
      (models.length &&
      prior?.coaching?.missingDecisionInput === 'candidates' &&
      (!prior.coaching.category || prior.coaching.category === category)
        ? prior.coaching.objective
        : undefined) ??
      (models.length === 2 ? 'compare' : models.length ? 'lookup' : 'clarify'),
    subject:
      prior?.targets.length || prior?.displayed?.length
        ? advice?.subject
        : undefined,
    priority: advice?.priority,
    targetBudgets,
    mixed,
    models,
    selections,
    withdrawal,
    clear: options.clear,
    options: {
      storage: options.storage,
      colors: options.colors,
      conditions: options.conditions,
    },
    offerLimit,
    requiresBudgetClarification: requiresBudgetClarification || undefined,
    requiresShortlist: requiresShortlist || undefined,
    requiresOptionClarification: unresolved || undefined,
    budget,
  };
}

// Slot labels never contain shopper data. Only Baci can resolve them
// to the current operands or previous saved positions.
export const candidateLabel = (index: number) => `Candidate ${index + 1}`;

// A recovery provider advises on a task. All option values, identifiers
// outside the connector and spending limits stay inside Baci.
export function advisoryQuestion(brief: ReturnType<typeof shoppingBrief>) {
  return {
    action: brief.action,
    category: brief.category,
    priority: brief.priority,
    subject: brief.subject,
    models: brief.models.map((_, i) => candidateLabel(i)),
    hasBudget: !!brief.budget,
    requiresOptionClarification: brief.requiresOptionClarification,
  };
}
