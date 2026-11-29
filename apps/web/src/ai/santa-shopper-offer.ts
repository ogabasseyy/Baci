const UNITS = String.raw`GB|TB|MB|mAh|Hz|W|mm|inch(?:es)?|pro|max|plus|ultra|mini`;
const NUMBER = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?`;
/**
 * An amount that reads as money: a currency mark (with an optional "k"), 3+
 * digits or separators (not a bare year), a "k", or one or two digits right
 * after offer words. Only used to tell the team what the shopper offered.
 */
const SHOPPER_AMOUNT = new RegExp(
  [
    String.raw`(?:[₦$£€¥₹]|\b(?:NGN|USD|GBP|EUR|CAD|AUD|JPY|INR|BRL|ZAR|AED|KES|GHS|EGP|XAF|XOF|RWF|TZS|UGX)\s?|\bnaira\s?)\s?(${NUMBER})(?![\d,])\s?(k\b)?`,
    String.raw`\b((?:\d{1,3}(?:,\d{3})+|\d{3,})(?:\.\d+)?)(?![\d,])\s?(k\b)?(?!\s?(?:${UNITS})\b)`,
    String.raw`\b(\d{1,2}(?:\.\d+)?)\s?(k)\b`,
    String.raw`\b(?:pay|offer|budget|give|have|for|at|only)\s+(?:is\s+)?(\d{1,2}(?:\.\d+)?)\b(?![\w%]|[.,]\d)`,
  ].join('|'),
  'gi'
);

const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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
    // "Christmas 2026" is a year, not an offer.
    if (match[3] && !match[4] && /^(?:19|20)\d{2}$/.test(match[3])) return [];
    const raw = match[1] ?? match[3] ?? match[5] ?? match[7] ?? '';
    const kilo = Boolean(match[2] || match[4] || match[6]);
    const value = Number.parseFloat(raw.replace(/,/g, '')) * (kilo ? 1000 : 1);
    return Number.isFinite(value) ? [value] : [];
  });
}
