import { FAST_CATALOG_AMOUNT } from '@/config/fast-catalog-amount';
import { getFastCatalogBudgetCues } from './get-fast-catalog-budget-cues';
import { NUMERIC_FEATURE_TOKEN } from './ogabassey-catalog-agent-grounding-tokens';
import { readFastCatalogCurrencySuffix } from './read-fast-catalog-currency-suffix';
import { readFastCatalogCurrencyToken as currencyToken } from './read-fast-catalog-currency-token';

type CurrencyToken = NonNullable<ReturnType<typeof currencyToken>>;

// Return the complete upper operand length, zero for an ambiguous range,
// and undefined when there is no range. Only a receipt-backed replacement
// may discard both bounds. Ordinary searches must retain the lower limit.
function rangeLength(text: string, between: boolean) {
  const separator = (
    between
      ? /^\s{0,64}(?:and\b|[-–—]|to\b)\s{0,64}/iu
      : /^\s{0,64}(?:[-–—]|to\b)\s{0,64}/iu
  ).exec(text);
  if (!separator) return;
  const end = separator[0].length;
  const upper = normalizeBudgetGroups(text, [{ start: end, phrase: '' }]).slice(
    end
  );
  const prefix = currencyToken(upper, true)?.length ?? 0;
  const tail = upper.slice(prefix);
  if (!/^\s{0,64}\d/u.test(tail)) return;
  const amount = FAST_CATALOG_AMOUNT.exec(tail);
  if (!amount) return 0;
  const after = tail.slice(amount[0].length);
  if (ambiguousContinuation(after, amount)) return 0;
  return (
    end +
    prefix +
    amount[0].length +
    readFastCatalogCurrencySuffix(after).length
  );
}

function hasAttachedAmbiguousCode(rawAmount: string | undefined): boolean {
  const suffix = rawAmount?.replace(/[,.]+$/, '').match(/[A-Za-z]+$/)?.[0];
  if (!suffix) return false;
  const withoutMultiplier = suffix.replace(/^(?:million|thousand|k|m)/i, '');
  return [suffix, withoutMultiplier].some(
    (word) => currencyToken(word)?.ambiguous
  );
}

function isProductModelMax(text: string, index: number): boolean {
  // Only the immediately preceding words can identify a model name. A bounded
  // prefix avoids quadratic work on long inputs containing many Max tokens.
  const prefix = text.slice(Math.max(0, index - 128), index);
  if (
    /\b(?:phones?|smartphones?|iphones?|laptops?|macbooks?|tablets?|ipads?|earbuds?|headphones?|chargers?|accessor(?:y|ies)|products?|devices?)\s+(?:for|with)\s+[\p{L}\p{N}\s,'’-]{1,80}$/iu.test(
      prefix
    )
  )
    return false;
  const previousWord = prefix.match(/[\p{L}\p{N}-]+\s*$/u)?.[0].trim();
  return (
    !!previousWord &&
    !/^(?:a|an|the|my|your|our|with|at|for|of|is|be|have|has|need|want|max|limit|under|below|within|budget|price|cost|spend|phones?|smartphones?|laptops?|tablets?|earbuds?|headphones?|chargers?|accessor(?:y|ies)|products?|devices?)$/i.test(
      previousWord
    )
  );
}

// The same cue classification applies before and after a currency
// clarification. A product edition cannot introduce a second ceiling.
function modelNameBudgetCue(
  text: string,
  cue: { phrase: string; start: number }
) {
  return /^max\b/i.test(cue.phrase) && isProductModelMax(text, cue.start);
}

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

// Reject a numeric continuation unless the next operand carries its
// own unit. A detached unit can qualify a second operand only after a
// complete amount (a magnitude, currency suffix or non-groupable number).
function ambiguousContinuation(after: string, amount: RegExpExecArray) {
  if (!/^\s+\d/u.test(after)) return false;
  const [first, unit] = after.trimStart().split(/[\s,?!]+/u, 2);
  if (NUMERIC_FEATURE_TOKEN.test(first)) return false;
  const complete = amount[3] || amount[4] || !/^\d{1,3}$/u.test(amount[2]);
  return !(complete && numericFeature(first, unit));
}

/** Parse and remove only complete budget spans; unknown currencies fail closed. */
export function analyzeFastCatalogBudget(
  text: string,
  currencyCode?: string,
  source: 'query' | 'operand' | 'corrected' = 'query'
): {
  price?: { amount: number; exclusive: boolean };
  priceStart?: number;
  singleStrictBound?: true;
  searchText: string;
  hasBudget: boolean;
  referencesPriorBudget: boolean;
  priorBudgetComparison?: 'strict' | 'original';
  unresolvedRange?: boolean;
  invalid: boolean;
  ambiguousMax: boolean;
  ambiguousCurrency: boolean;
  unsupportedCurrency: boolean;
} {
  // A verified pending question already supplies the role of this
  // operand. Keep every unconsumed character visible to the caller.
  const { cues, referenceSpans }: ReturnType<typeof getFastCatalogBudgetCues> =
    source === 'operand'
      ? {
          cues: [
            {
              start: 0,
              phrase: '',
              between: false,
              label: false,
              exclusive: false,
              amountSpan: (end: number) => ({ start: 0, end }),
            },
          ],
          referenceSpans: [],
        }
      : getFastCatalogBudgetCues(text);
  const operands = normalizeBudgetGroups(text, cues);
  const spans: { start: number; end: number }[] = [...referenceSpans];
  let price: { amount: number; exclusive: boolean } | undefined;
  let priceStart: number | undefined;
  let monetarySpans = 0;
  let strictBound = false;
  let hasBudget = false;
  let invalid = false;
  let hasRange = false;
  let unresolvedRange = false;
  let ambiguousMax = false;
  let ambiguousCurrency = false;
  let unsupportedCurrency = false;

  for (const { amountSpan, phrase, start, exclusive, between } of cues) {
    const tail = operands.slice(start + phrase.length);
    const prefixCurrency = currencyToken(tail);
    const amountTail = tail.slice(prefixCurrency?.length ?? 0);
    const amount = FAST_CATALOG_AMOUNT.exec(amountTail);
    const afterAmount = amount ? amountTail.slice(amount[0].length) : '';
    const suffix = amount
      ? readFastCatalogCurrencySuffix(afterAmount)
      : undefined;
    const upper = (suffix?.boundaries ?? [0])
      .map((boundary) => {
        const length = rangeLength(afterAmount.slice(boundary), between);
        return length ? boundary + length : length;
      })
      .find((length) => length !== undefined);
    const range = upper !== undefined;
    if (range) hasRange = true;
    const malformedMultiplier = amount
      ? /^\s*(?:million|thousand)[\p{L}\p{N}_]+/iu.exec(afterAmount)
      : null;
    const rawAmount = !amount
      ? /^\s*(?:(?:₦|ngn\s*|n(?=\d))\s*)?[\d,.]+[\p{L}\p{N}_,.]*/iu.exec(
          amountTail
        )
      : null;
    const rawSuffixCurrency = rawAmount
      ? currencyToken(amountTail.slice(rawAmount[0].length))
      : undefined;
    const consumed =
      (prefixCurrency?.length ?? 0) +
      (amount?.[0].length ?? rawAmount?.[0].length ?? 0) +
      (suffix?.length ||
        malformedMultiplier?.[0].length ||
        rawSuffixCurrency?.length ||
        0);
    const modelMax = modelNameBudgetCue(text, { phrase, start });
    if (modelMax) {
      if (
        amount &&
        (prefixCurrency ||
          suffix?.tokens.length ||
          amount[1] ||
          amount[3] ||
          amount[4] ||
          Number(amount[2].replaceAll(',', '')) >= 1000)
      )
        ambiguousMax = true;
      continue;
    }
    monetarySpans++;
    strictBound = exclusive;
    priceStart = start;
    hasBudget = true;
    // A later stated amount supersedes an incomplete budget.
    price = undefined;
    invalid = false;
    unsupportedCurrency = false;
    const mentionedCurrencies = [
      prefixCurrency,
      rawSuffixCurrency,
      ...(suffix?.tokens ?? []),
    ].filter((token): token is CurrencyToken => !!token);
    if (
      mentionedCurrencies.some((token) => token.ambiguous) ||
      hasAttachedAmbiguousCode(rawAmount?.[0])
    )
      ambiguousCurrency = true;
    if (amount && (amount[1] || amount[4]))
      mentionedCurrencies.push({ length: 0, code: 'NGN' });
    const storeCurrency = currencyCode?.toUpperCase();
    const wrongCurrency = mentionedCurrencies.some(
      (token) =>
        !token.code ||
        (storeCurrency ? token.code !== storeCurrency : token.code !== 'NGN')
    );
    if (wrongCurrency) unsupportedCurrency = true;
    if (
      between ||
      range ||
      !amount ||
      wrongCurrency ||
      ambiguousContinuation(afterAmount, amount) ||
      malformedMultiplier
    ) {
      invalid = true;
      // Keep a range in the query so its lower bound cannot be discarded by a
      // later maximum. Other incomplete cues can be superseded by an answer.
      if (!between && !range) {
        spans.push({ start, end: start + phrase.length + consumed });
      } else if (source === 'corrected') {
        if (!upper || !amount) unresolvedRange = true;
        else
          spans.push(
            amountSpan((prefixCurrency?.length ?? 0) + amount[0].length + upper)
          );
      }
      continue;
    }
    const value = Number(amount[2].replaceAll(',', ''));
    const multiplier = /^(?:m|million)$/i.test(amount[3] ?? '')
      ? 1_000_000
      : /^(?:k|thousand)$/i.test(amount[3] ?? '')
        ? 1_000
        : 1;
    const limit = value * multiplier;
    if (!Number.isFinite(limit) || limit <= 0 || limit > 1_000_000_000_000) {
      invalid = true;
      spans.push({ start, end: start + phrase.length + consumed });
      continue;
    }
    price = {
      amount: limit,
      exclusive,
    };
    spans.push(amountSpan(consumed));
  }

  const fragments: string[] = [];
  let end = 0;
  for (const span of spans.toSorted((a, b) => a.start - b.start)) {
    if (span.start >= end) fragments.push(text.slice(end, span.start), ' ');
    end = Math.max(end, span.end);
  }
  fragments.push(text.slice(end));
  return {
    price,
    ...(price && monetarySpans === 1 ? { priceStart } : {}),
    ...(strictBound && monetarySpans === 1 && !hasRange
      ? { singleStrictBound: true }
      : {}),
    searchText: fragments.join(''),
    hasBudget,
    referencesPriorBudget: referenceSpans.length > 0,
    priorBudgetComparison: referenceSpans.findLast(
      ({ comparison }) => comparison
    )?.comparison,
    ...(unresolvedRange ? { unresolvedRange: true } : {}),
    invalid: invalid || hasRange,
    ambiguousMax,
    ambiguousCurrency,
    unsupportedCurrency,
  };
}
