import {
  catalogConnectivity,
  hasAccessorySignal,
  resolveCatalogCategory,
} from '@/app/api/chat/fast-catalog-language';
import { fillMissingOptions } from '@/app/api/chat/fill-ogabassey-phone-options';
import { getOgabasseyComparisonOptions } from '@/app/api/chat/get-ogabassey-comparison-options';
import { getOgabasseyPhoneSpecTopic } from '@/app/api/chat/get-ogabassey-phone-spec-topic';
import { getPhoneLookupSubject } from '@/app/api/chat/get-phone-lookup-subject';
import {
  COMPARISON_REQUEST,
  getReferencedPhoneComparisonClauses,
} from '@/app/api/chat/get-referenced-phone-comparison-clauses';
import { hasNegatedPhoneSelection } from '@/app/api/chat/has-negated-phone-selection';
import { hasUnsupportedPhoneSelection } from '@/app/api/chat/has-unsupported-phone-selection';
import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';
import { merchantRefinements } from '@/app/api/chat/merchant-constraint';
import { parsePhoneOptions } from '@/app/api/chat/ogabassey-phone-options';
import { readPhoneStorageBounds } from '@/app/api/chat/read-phone-storage-bounds';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import type { DecisionEvidence } from './advance-coaching';
import {
  categories,
  categoryOptions,
  emptyOptions,
  optionTerms,
  ownedProducts,
  validatedOptions,
} from './catalogue-operands';
import type { Advice } from './private-interpretation';
import { shoppingBudgetEvidence } from './shopping-budget-evidence';

export {
  capacity,
  isCatalogueSelection,
  validFinish,
} from './catalogue-operands';

function collectEvidence(
  text: string,
  currency: string,
  prior?: ShoppingState,
  proposal?: ShoppingState['budget'],
  advice?: Advice
) {
  const action = advice?.action;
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
  const lookup = action ? action === 'price' || action === 'stock' : undefined;
  const {
    input,
    spans: detected,
    overflow,
    unboundModel,
  } = ownedProducts(namedClause, lookup);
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
  const {
    budget,
    targetBudgets,
    offerLimit,
    withdrawal,
    requiresBudgetClarification,
    namedMerchandise,
  } = shoppingBudgetEvidence({
    text,
    currency,
    category,
    spans,
    input,
    references,
    prior,
    proposal,
    action,
    categoryGoal: advice?.categoryGoal,
  });
  const saved = !!(
    prior?.targets.length ||
    prior?.displayed?.length ||
    prior?.catalogue?.slots.length
  );
  // Single-listing recovery verifies connectivity against each SKU.
  // Other workflows must still reject constraints they cannot enforce.
  const validationText =
    lookup && spans.length <= 1 ? catalogConnectivity(text).operand : text;
  const unresolved =
    ((spans.length > 0 || unboundModel || saved) &&
      hasUnsupportedPhoneSelection(
        validationText,
        getOgabasseyPhoneSpecTopic(text) ?? undefined,
        action === 'compare' || action === 'stock' || action === 'price'
          ? true
          : undefined
      )) ||
    readPhoneStorageBounds(text).size > 0 ||
    hasNegatedPhoneSelection(validationText);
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
  const subject =
    spans.length === 1 && lookup !== false
      ? getPhoneLookupSubject(input)
      : null;
  const tail = subject && input.slice(subject.requestEnd).trim();
  const base = parsePhoneOptions(input, true);
  // Apply verified refinements before either catalogue path selects a
  // variant. Unknown merchant attributes are never projected onto a phone.
  const supplemental = tail ? merchantRefinements(tail, currency, true) : null;
  const attached =
    supplemental && !supplemental.matchesAttributes
      ? fillMissingOptions(supplemental.options, base)
      : base;
  // The active decision can own a connector-recognized correction before
  // the shopper picks a model. Do not claim arbitrary free-standing names.
  const correction =
    !!prior?.coaching &&
    (!!attached.cleared?.length ||
      (attached.conditions.length > 0 && optionTerms(input)));
  const options =
    unresolved || selections
      ? emptyOptions()
      : spans.length || unboundModel || saved || correction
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
    wifiOnly: catalogConnectivity(text).wifiOnly,
    category,
    namedMerchandise,
    // A pending question is context, never the shopper's current action.
    // Only bind its objective after the planner resolves continuity.
    pendingObjective:
      !advice?.action &&
      models.length &&
      prior?.coaching?.missingDecisionInput === 'candidates' &&
      (!prior.coaching.category || prior.coaching.category === category)
        ? prior.coaching.objective
        : undefined,
    action:
      advice?.action ??
      (models.length === 2 ? 'compare' : models.length ? 'lookup' : 'clarify'),
    subject:
      prior?.targets.length ||
      prior?.displayed?.length ||
      prior?.catalogue?.slots.length
        ? advice?.subject
        : undefined,
    topic: advice?.topic,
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
    topic: brief.topic,
    category: brief.category,
    priority: brief.priority,
    subject: brief.subject,
    models: brief.models.map((_, i) => candidateLabel(i)),
    hasBudget: !!brief.budget,
    requiresOptionClarification: brief.requiresOptionClarification,
  };
}
