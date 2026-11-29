import { santaMinorUnits } from '@/lib/chatwoot/santa-price-terms';

const UNITS = String.raw`GB|TB|MB|mAh|Hz|W|mm|inch(?:es)?|pro|max|plus|ultra|mini`;
const NUMBER = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?`;
/**
 * An amount that reads as money: a currency (with an optional "k"), 3+ digits
 * or separators, a "k", or one or two digits right after offer words.
 */
const SHOPPER_AMOUNT = new RegExp(
  [
    String.raw`(?:₦|\bNGN\s?|\bnaira\s?)\s?(${NUMBER})(?![\d,])\s?(k\b)?`,
    String.raw`\b((?:\d{1,3}(?:,\d{3})+|\d{3,})(?:\.\d+)?)(?![\d,])\s?(k\b)?(?!\s?(?:${UNITS})\b)`,
    String.raw`\b(\d{1,2}(?:\.\d+)?)\s?(k)\b`,
    String.raw`\b(?:pay|offer|budget|give|have|for|at|only)\s+(?:is\s+)?(\d{1,2}(?:\.\d+)?)\b(?![\w%]|[.,]\d)`,
  ].join('|'),
  'gi'
);

const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const GENERIC = new Set(['phone', 'phones', 'with', 'from', 'used', 'new']);

/**
 * True when a shopper message names this product: every word of its name that
 * holds a number ("15", "s24") and at least one other word ("iphone"), so
 * "the iPhone 16" never counts for an iPhone 15.
 */
export function messageNamesProduct(
  message: string,
  productName: string
): boolean {
  const tokens = productName
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token && !GENERIC.has(token));
  const numbered = tokens.filter((token) => /\d/.test(token));
  const lettered = tokens.filter(
    (token) => !/\d/.test(token) && token.length >= 3
  );
  if (numbered.length === 0 && lettered.length === 0) return true;
  const words = new Set(message.toLowerCase().split(/[^a-z0-9]+/));
  return (
    numbered.every((token) => words.has(token)) &&
    (lettered.length === 0 || lettered.some((token) => words.has(token)))
  );
}

/** Money-like amounts in one shopper message, product-name numbers removed. */
export function shopperAmounts(message: string, productName = ''): number[] {
  const text = productName
    ? message.replace(new RegExp(escapeRegExp(productName), 'gi'), ' ')
    : message;
  return Array.from(text.matchAll(SHOPPER_AMOUNT)).flatMap((match) => {
    const raw = match[1] ?? match[3] ?? match[5] ?? match[7] ?? '';
    const kilo = Boolean(match[2] || match[4] || match[6]);
    const value = Number.parseFloat(raw.replace(/,/g, '')) * (kilo ? 1000 : 1);
    return Number.isFinite(value) ? [value] : [];
  });
}

/**
 * True when a shopper message that names this product offered this amount
 * ("70k for the iPhone 15"), so the team is never sent a number the model
 * invented or an offer the shopper made for another product.
 */
export function shopperOfferedAmount(
  messages: readonly string[],
  amount: number,
  productName: string
): boolean {
  const wanted = santaMinorUnits(amount);
  return messages.some(
    (message) =>
      messageNamesProduct(message, productName) &&
      shopperAmounts(message, productName).some(
        (value) => santaMinorUnits(value) === wanted
      )
  );
}
