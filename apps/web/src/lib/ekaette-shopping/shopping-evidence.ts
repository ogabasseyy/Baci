import { hasCatalogProductCue } from '@/app/api/chat/fast-catalog-language';
import { hasNegatedPhoneSelection } from '@/app/api/chat/has-negated-phone-selection';
import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';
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

// Never treat a substring inside a handle, URL or other compound
// identifier as a catalogue field. Leave its whole token out of evidence.
function catalogueInput(text: string) {
  return text
    .normalize('NFKC')
    .split(/\s+/u)
    .map((token) =>
      /[@#/:=+_]|[\p{L}\p{N}]\.[\p{L}]/u.test(token) ? '…' : token
    )
    .join(' ');
}
export function deviceModels(text: string) {
  const input = expandVerifiedFamily(catalogueInput(text));
  const matches = matchOgabasseyPhoneModels(input);
  let rest = input;
  for (const { start, end } of matches.toReversed())
    rest = `${rest.slice(0, start)} ${rest.slice(end)}`;
  // An unexplained long number is neither a SKU nor safe context for a lookup.
  if (/\b\d{5,}\b/u.test(rest) && !verifiedBudget(text, 'NGN')) return [];
  return matches
    .filter(
      ({ start, end }) =>
        /^([\s(]|$)/u.test(input[start - 1] ?? '') &&
        /^[\s),.!?]*$/u.test(input[end] ?? '')
    )
    .slice(0, 2)
    .map(({ model }) => model);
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
  const normalized = (
    hasNegatedPhoneSelection(text) ? '' : catalogueInput(text)
  )
    .toLowerCase()
    .normalize('NFKC')
    .replace(/\b(\d+)\s+(gb|tb)\b/gu, '$1$2')
    .replace(/\bopen[ -]box\b/gu, 'open_box')
    .replace(/\bbrand-new\b/gu, 'new');
  const tokens = normalized.split(/\s+/u);
  const rows = tokens.map((token) =>
    token.replace(/^[(!,]+|[.,!?;:)]+$/gu, '')
  );
  const product = (value: string) =>
    hasCatalogProductCue(value) || deviceModels(value).length > 0;
  for (const [index, token] of rows.entries()) {
    const size = /^(\d{1,2}|\d{3,5})(gb|tb)(?:-only)?$/u.exec(token);
    if (size) {
      const gb = Number(size[1]) * (size[2] === 'tb' ? 1024 : 1);
      if (capacity(gb)) storage.add(gb);
    }
    if (!product(token)) continue;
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
        else if (!/^\d+(?:gb|tb)$/u.test(value)) break;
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
    action: advice?.action,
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
