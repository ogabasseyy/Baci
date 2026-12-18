import { readFastCatalogCurrencyToken } from './read-fast-catalog-currency-token';

type CurrencyToken = NonNullable<
  ReturnType<typeof readFastCatalogCurrencyToken>
>;

/** Read adjacent currency qualifiers without consuming product preferences. */
export function readFastCatalogCurrencySuffix(text: string): {
  length: number;
  tokens: CurrencyToken[];
  boundaries: number[];
} {
  let length = 0;
  const tokens: CurrencyToken[] = [];
  const boundaries = [0];
  for (let count = 0; count <= 4; count++) {
    const tail = text.slice(length);
    if (
      /^\s{0,64}(?:(?:converted|convert)\s{1,32}(?:to|into)|(?:denominated|priced|payable|charged|quoted|listed)\s{1,32}in)\b/iu.test(
        tail
      )
    ) {
      tokens.push({ length: 0, ambiguous: true });
      break;
    }
    const prefix =
      /^(?:\s{0,64})(?:[-,;:./–—]{1,3}\s{0,64})?(?:in\s{1,64})?(?:([([])\s{0,64})?/iu.exec(
        tail
      );
    if (!prefix) break;
    const crossesSentence = prefix[0].includes('.');
    const rest = tail.slice(prefix[0].length);
    if (/^\s/u.test(rest)) {
      if (!crossesSentence) tokens.push({ length: 0, ambiguous: true });
      break;
    }
    const qualifiedDollar =
      /^(?:(?:[\p{L}.]{1,20}\s{1,32}){1,3}dollars?\b|[a-z]{1,4}\$)/iu.exec(
        rest
      );
    const token = qualifiedDollar
      ? { length: qualifiedDollar[0].length }
      : readFastCatalogCurrencyToken(rest, true);
    if (!token || (crossesSentence && token.ambiguous)) break;
    if (count === 4) {
      tokens.push({ length: 0, ambiguous: true });
      break;
    }
    let consumed = prefix[0].length + token.length;
    if (prefix[1]) {
      const closer = prefix[1] === '(' ? ')' : ']';
      const closing = /^\s{0,64}[)\]]/u.exec(tail.slice(consumed));
      if (!closing?.[0].endsWith(closer)) {
        tokens.push({ length: 0, ambiguous: true });
        break;
      }
      consumed += closing[0].length;
    }
    // A standalone denomination can correct an amount across a full stop.
    if (
      crossesSentence &&
      !/^\s*(?:only\s*)?[.!?'"”’)\]]*$/iu.test(tail.slice(consumed))
    )
      break;
    tokens.push(token);
    length += consumed;
    boundaries.push(length);
  }
  return { length, tokens, boundaries };
}
