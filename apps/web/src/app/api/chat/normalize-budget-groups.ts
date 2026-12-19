import { getFastCatalogBudgetCues } from './get-fast-catalog-budget-cues';
import { NUMERIC_FEATURE_TOKEN } from './ogabassey-catalog-agent-grounding-tokens';
import { readFastCatalogCurrencyToken as currencyToken } from './read-fast-catalog-currency-token';

// A unit can attach to the preceding value. Another number starts a
// separate operand, so "000 128GB" is never a single specification.
export function numericFeature(value: string, unit?: string) {
  return (
    NUMERIC_FEATURE_TOKEN.test(value) ||
    (!!unit && !/^\d/u.test(unit) && NUMERIC_FEATURE_TOKEN.test(value + unit))
  );
}

// Normalize only the numeric operand of an identified budget. Preserve
// offsets for catalogue evidence and comparisons. Never join arbitrary
// numbers in free text (model identifiers, quantities or account details).
export function normalizeBudgetGroups(
  text: string,
  cues: readonly { start: number; phrase: string }[] = getFastCatalogBudgetCues(
    text
  ).cues
) {
  let normalized = text;
  for (const { start, phrase } of cues) {
    const at = start + phrase.length;
    const unit = currencyToken(text.slice(at), true);
    const from = at + (unit?.length ?? 0);
    const amount =
      /^\s*(?:n(?=\d))?(\d{1,3}(?:\p{Zs}\d{3})+)(?![\p{L}\p{N}_])/iu.exec(
        text.slice(from)
      );
    if (!amount) continue;
    let end = from + amount[0].length;
    let groups = amount[1];
    const next = text
      .slice(end)
      .trimStart()
      .split(/[\s,.?!]/u, 1)[0];
    // Reserve the last three digits for a detached unit if present.
    // The continuation check below still rejects an incomplete amount.
    if (numericFeature(groups.slice(-3), next)) {
      end -= 4;
      groups = groups.slice(0, -4);
    }
    normalized =
      normalized.slice(0, end - groups.length) +
      groups.replace(/\p{Zs}/gu, ',') +
      normalized.slice(end);
  }
  return normalized;
}
