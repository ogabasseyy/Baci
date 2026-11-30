const UNITS = String.raw`GB|TB|MB|mAh|Hz|W|mm|inch(?:es)?|pro|max|plus|ultra|mini`;
const NUMBER = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?`;
const SUFFIXES = 'thousand|million|billion|mil|mn|bn|k|m|b';
const MULTIPLIERS: Record<string, number> = {
  k: 1e3,
  thousand: 1e3,
  m: 1e6,
  mn: 1e6,
  mil: 1e6,
  million: 1e6,
  b: 1e9,
  bn: 1e9,
  billion: 1e9,
};
const CURRENCY_MARK = String.raw`(?:[₦₵$£€¥₹]|\b(?:NGN|USD|GBP|EUR|CAD|AUD|JPY|INR|BRL|ZAR|AED|KES|GHS|EGP|XAF|XOF|RWF|TZS|UGX)\s?|\bnaira\s?)`;
/**
 * An amount that reads as money: a currency mark (with an optional "k", "m"
 * or "bn"), 3+
 * digits or separators (not a bare year), a "k", or one or two digits right
 * after offer words. Only used to tell the team what the shopper offered.
 */
const SHOPPER_AMOUNT = new RegExp(
  [
    String.raw`${CURRENCY_MARK}\s?(${NUMBER})(?![\d,])(?:\s?(${SUFFIXES})\b)?`,
    String.raw`\b((?:\d{1,3}(?:,\d{3})+|\d{3,})(?:\.\d+)?)(?![\d,])\s?(k\b)?(?!\s?(?:${UNITS}|m|mn|mil|bn|b|thousand|million|billion)\b)`,
    String.raw`\b(\d{1,2}(?:\.\d+)?)\s?(k)\b|\b(${NUMBER})\s?(thousand|million|billion|mil|mn|bn)\b`,
    String.raw`\b(?:(?:can|could|will|would|do)\s(?:you|u)\s(?:do|take|accept)(?:\sit)?|pay|offer(?:s|ed|ing)?|budget|spend(?:ing)?|afford|giv(?:e|ing)|have|got|for|at|only)[\s:,-]+(?:(?:you|santa|me|is|of|be|only|just|up|to|about|around|like|under|max|maximum|at)\s+){0,4}(\d{1,2}(?:\.\d+)?)\b(?!(?:\s?(?:${SUFFIXES})\b)|[\w%]|[.,]\d)`,
    String.raw`\b(\d{1,2}(?:\.\d+)?)(?:\s?(${SUFFIXES})\b)?\s+(?:is\s+)?my\s+(?:(?:final|last|best|max)\s+)?(?:offer|budget)\b`,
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
  CA$: 'CAD',
  C$: 'CAD',
  AU$: 'AUD',
  A$: 'AUD',
  US$: 'USD',
  $: 'USD',
  '£': 'GBP',
  '€': 'EUR',
  '¥': 'JPY',
  '₹': 'INR',
  '₦': 'NGN',
  '₵': 'GHS',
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
// Prefixed dollars first, so "CA$50" is not read as US "$50".
const SYMBOLS = String.raw`(?:(?<![a-z])(?:CA|AU|US|C|A)\$|[$£€¥₹₦₵])`;
const CODE_WORDS = String.raw`\b(?:${FOREIGN_CODES.join('|')}|${CURRENCY_WORDS})\b`;
const MARKED_NUMBER = String.raw`\d[\d,.]*(?:\s?(?:${SUFFIXES}))?`;
/** A mark before the number, or after it ("700$", not the "2 $" in "2 $50"). */
const MARKED_AMOUNT = new RegExp(
  String.raw`(${SYMBOLS}|${CODE_WORDS})\s?${MARKED_NUMBER}\b|${MARKED_NUMBER}\s?(${CODE_WORDS}|${SYMBOLS}(?!\s?\d))`,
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
        SYMBOL_CODES[marker.toUpperCase()] ??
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
  // "70.000" is seventy thousand to some and seventy to others: no amount is
  // better than a wrong one.
  const clear = message.replace(/\b\d{1,3}(?:\.\d{3})+(?:,\d+)?(?!\d)/g, ' ');
  let text = productName
    ? clear.replace(new RegExp(escapeRegExp(productName), 'gi'), ' ')
    : clear;
  for (const token of productName.toLowerCase().split(/[^a-z0-9]+/)) {
    if (/\d/.test(token)) {
      // Not where it carries a currency mark or follows offer words: that is
      // an offer which happens to equal the model number.
      text = text.replace(
        new RegExp(
          String.raw`(?<!(?:${CURRENCY_MARK}|\b(?:pay|offer|offering)\s)\s?)\b${escapeRegExp(token)}\b`,
          'gi'
        ),
        ' '
      );
    }
  }
  return Array.from(text.matchAll(SHOPPER_AMOUNT)).flatMap((match) => {
    // "Christmas 2026" is a year, not an offer.
    if (match[3] && !match[4] && /^(?:19|20)\d{2}$/.test(match[3])) return [];
    const raw =
      match[1] ??
      match[3] ??
      match[5] ??
      match[7] ??
      match[9] ??
      match[10] ??
      '';
    const suffix = (
      match[2] ??
      match[4] ??
      match[6] ??
      match[8] ??
      match[11] ??
      ''
    ).toLowerCase();
    const value =
      Number.parseFloat(raw.replace(/,/g, '')) * (MULTIPLIERS[suffix] ?? 1);
    return Number.isFinite(value) ? [value] : [];
  });
}
