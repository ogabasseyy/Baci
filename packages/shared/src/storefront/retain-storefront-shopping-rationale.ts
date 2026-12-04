const CATALOG_AVAILABILITY =
  /\b(?:out of stock|in stock|current price and stock|condition-specific prices or stock)\b/i;
const MONEY =
  /(?:[\p{Sc}]|\b(?:NGN|USD|GBP|EUR|CAD|GHS|KES|ZAR)\b)\s*\d[\d,.]*/giu;

/** Keep the reason for a recommendation while refreshing live catalog facts. */
export function retainStorefrontShoppingRationale(text: string): string {
  return text
    .split(/\n[ \t]*\n/)
    .filter((paragraph) => !CATALOG_AVAILABILITY.test(paragraph))
    .join('\n\n')
    .replace(MONEY, 'the previous price')
    .trim();
}
