import {
  analyzeFastCatalogBudget,
  normalizeBudgetGroups,
} from '@/app/api/chat/fast-catalog-budget';
import {
  getFastCatalogBudgetCues,
  isBudgetRemainder,
} from '@/app/api/chat/get-fast-catalog-budget-cues';
import { isStandaloneNairaBudget } from '@/app/api/chat/is-standalone-naira-budget';
import { NUMERIC_FEATURE_TOKEN } from '@/app/api/chat/ogabassey-catalog-agent-grounding-tokens';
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
        NUMERIC_FEATURE_TOKEN.test(scalar + after)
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
    if (
      NUMERIC_FEATURE_TOKEN.test(compact) ||
      NUMERIC_FEATURE_TOKEN.test(compact + next)
    )
      continue;
    const suffix = readFastCatalogCurrencySuffix(
      words.slice(index + consumed, index + consumed + 5).join(' ')
    );
    if (suffix.tokens.some((t) => t.code !== currency || t.ambiguous)) continue;
    const amount = analyzeFastCatalogBudget(`budget ${match[0]}`, currency);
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
  text: string,
  currency: string,
  pending = false
) {
  // Validate a grouped standalone answer as a single amount before any
  // token extraction. A Set of numeric values loses duplicates and zeroes.
  if (pending) {
    const tokens = text.trim().split(/\s+/u);
    if (tokens.filter((t) => /\d/u.test(t)).length > 1) {
      const grouped =
        /^(?:(₦|[A-Z]{3})\s*)?(\d{1,3}(?:\s\d{3})+)(?:\s*([A-Z]{3}))?$/iu.exec(
          text.trim()
        );
      if (!grouped || (grouped[1] && grouped[3])) return;
      const unit = grouped[1] ?? grouped[3];
      if (unit && (unit === '₦' ? 'NGN' : unit.toUpperCase()) !== currency)
        return;
      const amount = Number(grouped[2].replace(/\s/gu, ''));
      return amount > 0 && amount <= 1e9
        ? { amount, currency, exclusive: false }
        : undefined;
    }
  }
  // A single decimal in response to a verified question inherits the
  // store currency. Never infer that unit from a substring of a message.
  if (
    pending &&
    /^[A-Z]{3}$/u.test(currency) &&
    /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?$/u.test(text.trim())
  ) {
    const amount = Number(text.trim().replaceAll(',', ''));
    return amount > 0 && amount <= 1e9
      ? { amount, currency, exclusive: false }
      : undefined;
  }
  if (!pending && isStandaloneNairaBudget(text)) return;
  // Only the whole answer to a pending amount may be unitless.
  // A number inside free text must carry a currency or price magnitude.
  const standalone =
    pending &&
    text
      .trim()
      .split(/\s+/u)
      .every(
        (token) =>
          token.toUpperCase() === currency ||
          /^[₦]?\d[\d,.]*[km]?$/iu.test(token)
      );
  const limit = analyzeFastCatalogBudget(text, currency);
  // A numeric operand inside the catalogue's explicit price span already
  // has a unit. A free-standing number still requires a pending question.
  const candidates = readShoppingAmounts(
    text,
    currency,
    standalone || !!limit.price
  );
  if (
    !limit.invalid &&
    !limit.ambiguousCurrency &&
    !limit.unsupportedCurrency &&
    limit.price &&
    candidates.has(limit.price.amount)
  )
    return { ...limit.price, currency };
  if (standalone && candidates.size === 1) {
    const tokens = text.trim().split(/\s+/u);
    if (
      tokens.length <= 2 &&
      tokens.every(
        (token) =>
          token.toUpperCase() === currency ||
          /^[₦]?\d[\d,.]*[km]?$/iu.test(token)
      )
    )
      return { amount: Array.from(candidates)[0], currency, exclusive: false };
  }
  return undefined;
}

// Call only in a verified spending slot. The money parser must account
// for the entire answer before it can advance a decision on its own.
export function spendingAnswer(text: string, currency: string) {
  const amount = verifiedBudget(text, currency, true);
  if (!amount) return;
  const { cues } = getFastCatalogBudgetCues(text);
  if (!cues.length) return amount;
  if (
    cues.length === 1 &&
    isBudgetRemainder(analyzeFastCatalogBudget(text, currency).searchText)
  )
    return amount;
}
