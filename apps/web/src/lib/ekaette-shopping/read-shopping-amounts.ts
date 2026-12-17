import { analyzeFastCatalogBudget } from '@/app/api/chat/fast-catalog-budget';
import { NUMERIC_FEATURE_TOKEN } from '@/app/api/chat/ogabassey-catalog-agent-grounding-tokens';
import { readFastCatalogCurrencySuffix } from '@/app/api/chat/read-fast-catalog-currency-suffix';
import { readFastCatalogCurrencyToken } from '@/app/api/chat/read-fast-catalog-currency-token';
import { FAST_CATALOG_AMOUNT } from '@/config/fast-catalog-amount';

// Recognize explicit money tokens independently of the language used to
// describe them. Only a matching planner decision can make one a ceiling.
export function readShoppingAmounts(text: string, currency: string) {
  const amounts = new Set<number>();
  const words = text.split(/\s+/u);
  // Explicit ISO prices work independently of a merchant's language. A bare
  // number, hardware size or ambiguous currency symbol cannot authorize a cap.
  if (/^[A-Z]{3}$/.test(currency)) {
    for (const [index, word] of words.entries()) {
      if (word.toUpperCase().replace(/[.,?!]$/u, '') !== currency) continue;
      for (const adjacent of [words[index - 1], words[index + 1]]) {
        if (
          !adjacent ||
          !/^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?[.?!,]?$/u.test(adjacent)
        )
          continue;
        const number = Number(
          adjacent.replaceAll(',', '').replace(/[.?!]$/u, '')
        );
        if (number > 0 && number <= 1e9) amounts.add(number);
      }
    }
  }
  if (currency !== 'NGN') return amounts;
  for (const [index, token] of words.entries()) {
    const match = FAST_CATALOG_AMOUNT.exec(token);
    if (
      !match ||
      !(match[1] || match[3] || match[4]) ||
      !/^([.,!?])?$/.test(token.slice(match[0].length))
    )
      continue;
    if (
      NUMERIC_FEATURE_TOKEN.test(match[0]) ||
      readFastCatalogCurrencyToken(words[index - 1] ?? '')
    )
      continue;
    const suffix = readFastCatalogCurrencySuffix(
      words.slice(index + 1, index + 6).join(' ')
    );
    if (suffix.tokens.some((token) => token.code !== currency)) continue;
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
