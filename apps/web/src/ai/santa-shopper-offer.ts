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
 * holds a number ("15", "s24", sizes aside) and most of its other words, so
 * "the iPhone 16" never counts for an iPhone 15, nor "MacBook Pro" for Air.
 */
export function messageNamesProduct(
  message: string,
  productName: string
): boolean {
  const tokens = productName
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token && !GENERIC.has(token));
  // A storage size ("256gb") is a detail, not what tells models apart.
  const numbered = tokens.filter(
    (token) => /\d/.test(token) && !/^\d+(?:gb|tb)$/.test(token)
  );
  const lettered = tokens.filter(
    (token) => !/\d/.test(token) && token.length >= 3
  );
  if (numbered.length === 0 && lettered.length === 0) return true;
  const words = new Set(message.toLowerCase().split(/[^a-z0-9]+/));
  return (
    numbered.every((token) => words.has(token)) &&
    // Most of the other words, so "MacBook Pro" is not "MacBook Air".
    lettered.filter((token) => words.has(token)).length * 2 > lettered.length
  );
}

const FOREIGN_CODES = [
  'USD',
  'GBP',
  'EUR',
  'CAD',
  'AUD',
  'JPY',
  'INR',
  'BRL',
  'ZAR',
  'AED',
  'KES',
  'GHS',
  'EGP',
  'XAF',
  'XOF',
  'RWF',
  'TZS',
  'UGX',
  'NGN',
];
const SYMBOL_CODES: Record<string, string> = {
  $: 'USD',
  '£': 'GBP',
  '€': 'EUR',
  '¥': 'JPY',
  '₹': 'INR',
  '₦': 'NGN',
};
const WORD_CODES: Record<string, string> = {
  dollar: 'USD',
  dollars: 'USD',
  pound: 'GBP',
  pounds: 'GBP',
  euro: 'EUR',
  euros: 'EUR',
  naira: 'NGN',
  cedi: 'GHS',
  cedis: 'GHS',
  rand: 'ZAR',
  dirham: 'AED',
  dirhams: 'AED',
  rupee: 'INR',
  rupees: 'INR',
  yen: 'JPY',
  shilling: 'KES',
  shillings: 'KES',
  franc: 'XAF',
  francs: 'XAF',
};
const CURRENCY_WORDS = Object.keys(WORD_CODES).join('|');
const MARKED_AMOUNT = new RegExp(
  String.raw`([$£€¥₹₦]|\b(?:${FOREIGN_CODES.join('|')})\b)\s?\d[\d,.]*\s?k?\b|\d[\d,.]*\s?k?\s?(\b(?:${FOREIGN_CODES.join('|')}|${CURRENCY_WORDS})\b)`,
  'gi'
);

/** The message with amounts marked in another currency removed. */
export function withoutForeignAmounts(
  message: string,
  currency: string
): string {
  return message.replace(
    MARKED_AMOUNT,
    (whole, before?: string, after?: string) => {
      const marker = (before ?? after ?? '').trim();
      const code =
        SYMBOL_CODES[marker] ??
        WORD_CODES[marker.toLowerCase()] ??
        marker.toUpperCase();
      return code === currency.toUpperCase() ? whole : ' ';
    }
  );
}

/** Money-like amounts in one shopper message, product-name numbers removed. */
export function shopperAmounts(message: string, productName = ''): number[] {
  // The whole name, then each numbered word of it on its own, so "the 105
  // Nokia" leaves no model number behind to be read as an amount.
  let text = productName
    ? message.replace(new RegExp(escapeRegExp(productName), 'gi'), ' ')
    : message;
  for (const token of productName.toLowerCase().split(/[^a-z0-9]+/)) {
    if (/\d/.test(token)) {
      text = text.replace(
        new RegExp(String.raw`\b${escapeRegExp(token)}\b`, 'gi'),
        ' '
      );
    }
  }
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
  productName: string,
  currency = 'NGN'
): boolean {
  const wanted = santaMinorUnits(amount);
  return messages.some(
    (message) =>
      messageNamesProduct(message, productName) &&
      shopperAmounts(
        withoutForeignAmounts(message, currency),
        productName
      ).some((value) => santaMinorUnits(value) === wanted)
  );
}
