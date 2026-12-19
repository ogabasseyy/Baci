import { catalogSearchTerms } from '@/app/api/chat/fast-catalog-intent';
import {
  hasCatalogProductCue,
  resolveCatalogCategory,
} from '@/app/api/chat/fast-catalog-language';
import { getFastCatalogBudgetCues } from '@/app/api/chat/get-fast-catalog-budget-cues';
import { COMPARISON_REQUEST } from '@/app/api/chat/get-referenced-phone-comparison-clauses';
import { hasNegatedPhoneSelection } from '@/app/api/chat/has-negated-phone-selection';
import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';
import { parsePhoneOptions } from '@/app/api/chat/ogabassey-phone-options';
import { readPhoneStorageBounds } from '@/app/api/chat/read-phone-storage-bounds';

import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import type { DecisionEvidence } from './advance-coaching';
import type { Advice } from './private-interpretation';
import { verifiedBudget } from './read-shopping-amounts';
import { expandVerifiedFamily } from './verifies-family-suffix';

// Only connector identifiers can be proposed. Matching a word in a message
// is never sufficient to give a planner ownership of an attribute.
export const finishes = new Set(
  'black white red yellow green pink purple blue silver gold midnight starlight graphite titanium gray orange coral lavender mint'.split(
    ' '
  )
);
export const capacity = (n: number) =>
  [16, 32, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384].includes(n);

// A model must occupy a catalogue operand. Mere occurrence anywhere in
// prose is insufficient. Keep the same connector normalization used by
// search, and never expose residual search terms to the provider.
function catalogueInput(text: string) {
  return text.normalize('NFKC').trim().replace(/\s+/gu, ' ');
}
const categories = [
  'phones',
  'laptops',
  'tablets',
  'accessories',
  'earbuds',
].map((slug) => ({ slug }));
function optionTerm(part: string) {
  return (
    !part ||
    finishes.has(part) ||
    part === 'used' ||
    part === 'new' ||
    !!capacityToken(part)
  );
}
function optionTerms(text: string) {
  const terms = catalogSearchTerms(text)
    .toLowerCase()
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
  return { input, spans: result.slice(0, 2) };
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
function capacityToken(token: string) {
  const size = /^(\d{1,5})(gb|tb)(?:-only)?$/iu.exec(token);
  if (!size) return;
  const gb = Number(size[1]) * (size[2].toLowerCase() === 'tb' ? 1024 : 1);
  return capacity(gb) ? gb : undefined;
}

type Condition = 'used' | 'new' | 'open_box';
function collectEvidence(
  text: string,
  currency: string,
  prior?: ShoppingState,
  proposal?: ShoppingState['budget']
) {
  const amount = verifiedBudget(
    text,
    currency,
    prior?.coaching?.missingDecisionInput === 'budget'
  );
  const colors = new Set<string>();
  const conditions = new Set<Condition>();
  const storage = new Set<number>();
  // Bind only a contiguous product identifier and its typed options.
  // Unattached strings, even real finishes, are not option identifiers.
  const { input, spans } = productSpans(text);
  // The money field is owned by the same validated shopping request.
  // Never copy a bare or free-standing amount from another sentence.
  const pending = prior?.coaching?.missingDecisionInput === 'budget';
  // A semantic topic is never evidence of what a number measures.
  // Only the catalogue expression immediately owning the currency span,
  // or a standalone answer to a pending question, can disclose a limit.
  const cues = amount ? getFastCatalogBudgetCues(text).cues : [];
  const prefix =
    cues.length === 1 ? text.slice(0, cues[0].start).trim() : undefined;
  const direct =
    prefix !== undefined && (prefix ? isCatalogueSelection(prefix) : pending);
  const standalone = pending && !cues.length && amount;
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
  const budget = direct || standalone || confirmed ? amount : undefined;
  const unresolved =
    readPhoneStorageBounds(input).size > 0 || hasNegatedPhoneSelection(text);
  const selections = spans.map(({ model }) => ({
    model,
    storage: new Set<number>(),
    colors: new Set<string>(),
    conditions: new Set<Condition>(),
  }));
  let selectionIndex = 0;
  let phrase = input.replaceAll('\u0000', ' ');
  for (const { start, end } of spans.toReversed()) {
    phrase = `${phrase.slice(0, start)}\u0000${phrase.slice(end)}`;
  }
  const normalized = (unresolved ? '' : phrase)
    .toLowerCase()
    .replace(/\b(\d+)\s+(gb|tb)\b/gu, '$1$2')
    .replace(/\bopen[ -]box\b/gu, 'open_box')
    .replace(/\bbrand-new\b/gu, 'new');
  // A standalone capacity correction must consume the entire catalogue
  // request. A scalar inside another field cannot become a correction.
  const scalar = capacityToken(
    catalogSearchTerms(normalized.replace(/\p{Extended_Pictographic}/gu, ' '))
  );
  if (scalar) storage.add(scalar);
  // Delegate local option attachment and synonyms to the same connector
  // that verifies a lookup. Do not carry unattached tokens across products.
  if (!unresolved && spans.length === 1 && isCatalogueSelection(input)) {
    const attached = parsePhoneOptions(input, true);
    for (const c of attached.colors) if (finishes.has(c)) colors.add(c);
    for (const value of attached.storage)
      if (capacity(value)) storage.add(value);
    for (const c of attached.conditions)
      if (c === 'used' || c === 'new' || c === 'open_box') conditions.add(c);
  }
  const tokens = normalized.split(/\s+/u);
  const rows = tokens.map((token) =>
    token.replace(/^[(!,]+|[.,!?;:)]+$/gu, '')
  );
  for (const [index, token] of rows.entries()) {
    if (
      token !== '\u0000' &&
      (!hasCatalogProductCue(token) || matchOgabasseyPhoneModels(token).length)
    )
      continue;
    // Only a category inside a catalogue operand may own options.
    // A category mentioned later in unrelated prose is not an anchor.
    if (token !== '\u0000' && !optionTerms(rows.slice(0, index).join(' ')))
      continue;
    const target =
      token === '\u0000' ? selections[selectionIndex++] : undefined;
    for (const direction of [1, -1]) {
      for (
        let offset = index + direction;
        offset >= 0 && offset < rows.length;
        offset += direction
      ) {
        const value = rows[offset];
        if (
          tokens[Math.min(offset, offset - direction)] !==
          rows[Math.min(offset, offset - direction)]
        )
          break;
        if (value === 'new' || value === 'used' || value === 'open_box') {
          conditions.add(value);
          target?.conditions.add(value);
        } else if (finishes.has(value)) {
          colors.add(value);
          target?.colors.add(value);
        } else {
          const size = capacityToken(value);
          if (!size) break;
          storage.add(size);
          target?.storage.add(size);
        }
      }
    }
  }
  return {
    budget,
    unresolved,
    models: spans.map(({ model }) => model),
    selections:
      !unresolved && spans.length > 1
        ? selections.map(({ model, storage, colors, conditions }) => ({
            model,
            storage: [...storage],
            colors: [...colors],
            conditions: [...conditions],
          }))
        : undefined,
    options: {
      storage: [...storage],
      colors: [...colors],
      conditions: [...conditions],
    },
  };
}

export function decisionEvidence(
  text: string,
  currency: string,
  prior?: ShoppingState,
  proposal?: ShoppingState['budget']
): DecisionEvidence {
  const { budget, options } = collectEvidence(text, currency, prior, proposal);
  return { budget, options };
}

// Build a new object from scalar slots. Do not spread a message, planner
// output, or response from a merchant connector into a recovery request.
export function shoppingBrief(
  text: string,
  currency: string,
  advice?: Advice,
  prior?: ShoppingState
) {
  const { budget, options, models, selections, unresolved } = collectEvidence(
    text,
    currency,
    prior
  );
  return {
    category: models.length
      ? 'phones'
      : resolveCatalogCategory(text, categories)?.slug,
    action:
      advice?.action ??
      (models.length === 2 ? 'compare' : models.length ? 'lookup' : 'clarify'),
    subject:
      prior?.targets.length || prior?.displayed?.length
        ? advice?.subject
        : undefined,
    priority: advice?.priority,
    models,
    selections,
    options: selections ? { storage: [], conditions: [], colors: [] } : options,
    requiresOptionClarification: unresolved || undefined,
    budget,
  };
}

// A recovery provider advises on a task. All option values, identifiers
// outside the connector and spending limits stay inside Baci.
export function advisoryQuestion(brief: ReturnType<typeof shoppingBrief>) {
  return {
    action: brief.action,
    category: brief.category,
    priority: brief.priority,
    subject: brief.subject,
    models: brief.models,
    hasBudget: !!brief.budget,
    requiresOptionClarification: brief.requiresOptionClarification,
  };
}
