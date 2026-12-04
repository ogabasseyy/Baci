const CATALOG_AVAILABILITY =
  /\b(?:out of stock|in stock|current price and stock|condition-specific prices or stock)\b/i;
const CURRENCY = String.raw`(?:\p{Sc}|\b(?:NGN|USD|GBP|EUR|CAD|GHS|KES|ZAR)\b)`;
const AMOUNT = String.raw`\d(?:[\d,.]*\d)?`;
const MONEY = new RegExp(
  String.raw`${CURRENCY}\s*${AMOUNT}|\b${AMOUNT}\s*(?:${CURRENCY}|\b(?:naira|dollars?|pounds?|euros?)\b)`,
  'giu'
);

/** Keep the reason for a recommendation while refreshing live catalog facts. */
export function retainStorefrontShoppingRationale(text: string): string {
  return text
    .split(/\n[ \t]*\n/)
    .filter((paragraph) => !CATALOG_AVAILABILITY.test(paragraph))
    .join('\n\n')
    .replace(MONEY, 'the previous price')
    .trim();
}
