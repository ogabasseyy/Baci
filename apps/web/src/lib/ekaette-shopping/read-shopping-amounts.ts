import {
  analyzeFastCatalogBudget,
  modelNameBudgetCue,
  normalizeBudgetGroups,
  numericFeature,
} from '@/app/api/chat/fast-catalog-budget';
import { hasNegatedBudget } from '@/app/api/chat/fast-catalog-language';
import {
  getFastCatalogBudgetCues,
  isBudgetRemainder,
} from '@/app/api/chat/get-fast-catalog-budget-cues';
import { isStandaloneNairaBudget } from '@/app/api/chat/is-standalone-naira-budget';
import { readFastCatalogCurrencySuffix } from '@/app/api/chat/read-fast-catalog-currency-suffix';
import { readFastCatalogCurrencyToken } from '@/app/api/chat/read-fast-catalog-currency-token';
import { FAST_CATALOG_AMOUNT } from '@/config/fast-catalog-amount';

// Recognize explicit money tokens independently of the language used to
// describe them. Only a matching planner decision can make one a ceiling.
export function readShoppingAmounts(
  text: string,
  currency: string,
  allowBare = true
) {
  const amounts = new Set<number>();
  const words = normalizeBudgetGroups(text).split(/\s+/u);
  // Explicit ISO prices work independently of a merchant's language. A bare
  // number, hardware size or ambiguous currency symbol cannot authorize a cap.
  if (currency !== 'NGN' && /^[A-Z]{3}$/.test(currency)) {
    for (const [index, word] of words.entries()) {
      if (word.toUpperCase().replace(/[.,?!]$/u, '') !== currency) continue;
      // An ISO code introduces its following amount when both adjacent
      // tokens are numeric (e.g. model number, ISO code, price).
      const numeric = /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?[.?!,]?$/u;
      const at = numeric.test(words[index + 1] ?? '') ? index + 1 : index - 1;
      const adjacent = words[at];
      if (!adjacent || !numeric.test(adjacent)) continue;
      const before = words[at - 1] ?? '';
      const after = words[at + 1] ?? '';
      const prefix = readFastCatalogCurrencyToken(before, true);
      const suffix = readFastCatalogCurrencySuffix(
        words.slice(at + 1, at + 6).join(' ')
      );
      const scalar = adjacent.replaceAll(',', '').replace(/[.?!]$/u, '');
      if (
        (prefix && prefix.code !== currency) ||
        suffix.tokens.some((t) => t.code !== currency || t.ambiguous) ||
        numericFeature(scalar, after)
      )
        continue;
      const number = Number(scalar);
      if (number > 0 && number <= 1e9) amounts.add(number);
    }
  }
  if (currency !== 'NGN') return amounts;
  for (const [index, token] of words.entries()) {
    // A single amount may contain a currency, a separated magnitude and
    // a currency suffix. Consume the full numeric span before validating it.
    const span = words.slice(index, index + 6).join(' ');
    const match = FAST_CATALOG_AMOUNT.exec(span);
    if (!match || !/^(?:[,.!?]?(?:\s|$))/u.test(span.slice(match[0].length)))
      continue;
    const previous = readFastCatalogCurrencyToken(words[index - 1] ?? '', true);
    if (
      previous ||
      !token ||
      !(
        match[1] ||
        match[3] ||
        match[4] ||
        (allowBare && Number(match[2].replaceAll(',', '')) >= 1000)
      )
    )
      continue;
    const consumed = match[0].split(/\s+/u).length;
    // Currency markers shared by adjacent numbers belong to the following
    // price. Do not treat the previous model number as another price.
    if (
      match[4] &&
      /^(?:₦|ngn)$/iu.test(match[4]) &&
      /^\d/u.test(words[index + consumed] ?? '')
    )
      continue;
    const compact = match[0].replaceAll(/[,\s]/gu, '');
    const next = words[index + consumed]?.replace(/[,.!?]+$/u, '') ?? '';
    if (numericFeature(compact, next)) continue;
    const suffix = readFastCatalogCurrencySuffix(
      words.slice(index + consumed, index + consumed + 5).join(' ')
    );
    if (suffix.tokens.some((t) => t.code !== currency || t.ambiguous)) continue;
    const amount = analyzeFastCatalogBudget(match[0], currency, 'operand');
    if (
      amount.price &&
      !amount.invalid &&
      !amount.unsupportedCurrency &&
      !amount.ambiguousCurrency
    )
      amounts.add(amount.price.amount);
  }
  return amounts;
}

// A currency marker proves the unit but not the purpose of a number.
// Bind a proposed limit to the same validated search used by the catalog.
export function verifiedBudget(
  input: string,
  currency: string,
  pending = false
) {
  // The catalogue supports ceilings only. A rejected ceiling is not a
  // smaller budget, even when a planner has identified a shopping goal.
  if (hasNegatedBudget(input)) return;
  // A verified slot can own an unlabelled operand at the start. All
  // other operands use the same price spans as a first-turn search.
  const text = pending
    ? normalizeBudgetGroups(input, [
        { start: 0, phrase: '' },
        ...getFastCatalogBudgetCues(input).cues,
      ])
    : input;
  if (!pending && isStandaloneNairaBudget(text)) return;
  // A pending question supplies the missing budget cue, never a missing
  // operand. Parse the entire response with the catalogue's money grammar
  // instead of checking its individual words against a second grammar.
  const explicit = analyzeFastCatalogBudget(text, currency);
  const standalone =
    pending && !explicit.hasBudget && !explicit.referencesPriorBudget;
  if (
    standalone &&
    text
      .trim()
      .split(/\s+/u)
      .filter((t) => /\d/u.test(t)).length > 1
  )
    return;
  const limit = standalone
    ? analyzeFastCatalogBudget(text, currency, 'operand')
    : explicit;
  if (
    limit.invalid ||
    limit.ambiguousCurrency ||
    limit.unsupportedCurrency ||
    !limit.price ||
    limit.price.amount > 1e9 ||
    (standalone &&
      (limit.priceStart !== 0 ||
        limit.searchText
          .trim()
          .replace(/[.!?]+$/u, '')
          .trim()))
  )
    return;
  // The catalogue parser already verified the unit, currency and bound.
  // A pending slot supplies the denomination for a complete scalar or a
  // complete ceiling, including a symbol rather than a written ISO code.
  if (pending && /^[A-Z]{3}$/u.test(currency)) {
    const { cues } = getFastCatalogBudgetCues(text);
    const operand = standalone
      ? text
      : cues.length === 1 && isBudgetRemainder(limit.searchText)
        ? text.slice(cues[0].start + cues[0].phrase.length)
        : undefined;
    if (operand !== undefined) {
      const prefix = readFastCatalogCurrencyToken(operand, true);
      const scalar = FAST_CATALOG_AMOUNT.exec(
        operand.slice(prefix?.length ?? 0)
      );
      // A verified slot has already consumed the full monetary expression.
      // Reinterpreting a magnitude as a loose number would let an unrelated
      // product-spec parser overrule the currency and unit we just verified.
      if (scalar) {
        if ((scalar[2].split('.')[1]?.length ?? 0) > 2) return;
        return { ...limit.price, currency };
      }
    }
  }
  const candidates = readShoppingAmounts(text, currency, true);
  if (candidates.has(limit.price.amount)) return { ...limit.price, currency };
  return undefined;
}

// A currency mismatch invalidates the amount, not the comparison.
// Keep a single bound only. A range or competing amounts need a new one.
export function pendingBudgetExclusive(text: string) {
  const cues = getFastCatalogBudgetCues(text).cues.filter(
    (cue) => !modelNameBudgetCue(text, cue)
  );
  return cues.length === 1 && cues[0].exclusive && !hasNegatedBudget(text);
}

// Call only in a verified spending slot. The money parser must account
// for the entire answer before it can advance a decision on its own.
export function spendingAnswer(
  text: string,
  currency: string,
  pendingExclusive = false
) {
  const amount = verifiedBudget(text, currency, true);
  if (!amount) return;
  const { cues } = getFastCatalogBudgetCues(text);
  // A bare number and a currency-prefixed scalar have no comparator.
  // A complete new ceiling, including an inclusive one, supersedes it.
  if (!cues.length || (cues.length === 1 && !cues[0].phrase))
    return { ...amount, exclusive: pendingExclusive };
  if (
    cues.length === 1 &&
    isBudgetRemainder(analyzeFastCatalogBudget(text, currency).searchText)
  )
    return amount;
}
