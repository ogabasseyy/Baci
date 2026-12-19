import { catalogSearchTerms } from '@/app/api/chat/fast-catalog-intent';
import {
  hasCatalogProductCue,
  resolveCatalogCategory,
} from '@/app/api/chat/fast-catalog-language';
import { hasNegatedPhoneSelection } from '@/app/api/chat/has-negated-phone-selection';
import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';
import { readPhoneStorageBounds } from '@/app/api/chat/read-phone-storage-bounds';
import { ekaettePhoneOptionPatterns } from '@/config/ekaette-phone-option-patterns';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import type { DecisionEvidence } from './advance-coaching';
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
      detected[1].start > detected[0].end &&
      /^[\s,]*(?:or|and|vs\.?|versus|against)?[\s,]*$/iu.test(
        input.slice(detected[0].end, detected[1].start)
      );
    const options = residual
      .split(/\s+/u)
      .every(
        (part) =>
          !part ||
          finishes.has(part) ||
          part === 'used' ||
          part === 'new' ||
          !!capacityToken(part)
      );
    if (!options && !(pair && (previous > 0 || !residual.includes(' '))))
      continue;
    result.push(match);
  }
  return { input, spans: result.slice(0, 2) };
}
export function deviceModels(text: string) {
  return productSpans(text).spans.map(({ model }) => model);
}
function capacityToken(token: string) {
  const size = /^(\d{1,5})(gb|tb)(?:-only)?$/iu.exec(token);
  if (!size) return;
  const gb = Number(size[1]) * (size[2].toLowerCase() === 'tb' ? 1024 : 1);
  return capacity(gb) ? gb : undefined;
}

type Condition = 'used' | 'new' | 'open_box';
export function decisionEvidence(
  text: string,
  currency: string,
  prior?: ShoppingState
): DecisionEvidence {
  const budget = verifiedBudget(
    text,
    currency,
    prior?.coaching?.missingDecisionInput === 'budget'
  );
  const colors = new Set<string>();
  const conditions = new Set<Condition>();
  const storage = new Set<number>();
  // Bind only a contiguous product identifier and its typed options.
  // Unattached strings, even real finishes, are not option identifiers.
  const { input, spans } = productSpans(
    hasNegatedPhoneSelection(text) ? '' : text
  );
  let phrase = input.replaceAll('\u0000', ' ');
  for (const { start, end } of spans.toReversed()) {
    phrase = `${phrase.slice(0, start)}\u0000${phrase.slice(end)}`;
  }
  const normalized = phrase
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
  const bounds = readPhoneStorageBounds(normalized);
  for (const match of normalized.matchAll(ekaettePhoneOptionPatterns.storage)) {
    if (!bounds.has(match.index)) continue;
    const gb = capacityToken(match[0]);
    if (gb) storage.add(gb);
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
        if (value === 'new' || value === 'used' || value === 'open_box')
          conditions.add(value);
        else if (finishes.has(value)) colors.add(value);
        else {
          const size = capacityToken(value);
          if (!size) break;
          storage.add(size);
        }
      }
    }
  }
  return {
    budget,
    options: {
      storage: [...storage],
      colors: [...colors],
      conditions: [...conditions],
    },
  };
}

// Build a new object from scalar slots. Do not spread a message, planner
// output, or response from a merchant connector into a recovery request.
export function shoppingBrief(
  text: string,
  currency: string,
  advice?: import('./private-interpretation').Advice,
  prior?: ShoppingState
) {
  const { budget, options } = decisionEvidence(text, currency, prior);
  const models = deviceModels(text);
  return {
    category: models.length
      ? 'phones'
      : resolveCatalogCategory(text, categories)?.slug,
    action: advice?.action ?? (models.length ? 'lookup' : 'clarify'),
    subject:
      prior?.targets.length || prior?.displayed?.length
        ? advice?.subject
        : undefined,
    priority: advice?.priority,
    models,
    options,
    requiresOptionClarification: hasNegatedPhoneSelection(text) || undefined,
    budget,
  };
}
