/**
 * The simple code rule every Santa reply must pass: Santa never types money.
 * Prices reach the shopper only through `{{PRICE:<product>}}` placeholders the
 * store fills with checked prices. It looks for money-like content only, so
 * model names and sizes ("iPhone 15 128GB", "256 GB", "5000 mAh") pass.
 */
const PLACEHOLDER = /\{\{\s*PRICE\s*:[^}]*\}\}/gi;

const CURRENCY =
  /[₦$£€]|\b(?:naira|kobo|NGN|USD|GBP|EUR|GHS|KES|ZAR|dollars?|pounds? sterling|euros?|cedis?|shillings?)\b/i;
const SCALE_WORD = /\b(?:thousand|million|billion|grand|hundred)\b/i;
const SHORTHAND = /\b\d+(?:\.\d+)?\s?k\b/i;
const PERCENT = /\d\s?%|\b(?:per ?cent|percent)\b/i;
/** Digits of 1,000 or more, unless they are a size, a capacity or a year. */
const LARGE_NUMBER =
  /\b(?:\d{1,3}(?:,\d{3})+|\d{4,})(?:\.\d+)?\b(?!\s?(?:GB|TB|MB|mAh|Hz|W|mm|inch(?:es)?|px)\b)/gi;
const YEAR = /^(?:19|20)\d{2}$/;

export function containsSantaMoneyTalk(text: string): boolean {
  const words = text.replace(PLACEHOLDER, ' ');
  if (
    CURRENCY.test(words) ||
    SCALE_WORD.test(words) ||
    SHORTHAND.test(words) ||
    PERCENT.test(words)
  ) {
    return true;
  }
  return Array.from(words.matchAll(LARGE_NUMBER)).some(
    (match) => !YEAR.test(match[0])
  );
}

/**
 * Words about a price change or paying in parts. With no number they are not
 * money, but the store has checked no such deal, so a person should look.
 */
const DEAL_TERMS =
  /\b(?:instal(?:l)?ments?|payment plans?|down ?payments?|deposits?|part[- ]?payments?|pay small small|pay (?:later|monthly|in (?:parts|bits))|layaway|discount(?:s|ed)?|cheaper|price (?:drop|cut))\b/i;

export function mentionsSantaDealTerms(text: string): boolean {
  return DEAL_TERMS.test(text.replace(PLACEHOLDER, ' '));
}
