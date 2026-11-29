/**
 * The simple code rule every Santa reply must pass: Santa never types money.
 * Prices reach the shopper only through `{{PRICE:<product>}}` placeholders the
 * store fills with checked prices. It looks for money-like content only, so
 * model names and sizes ("iPhone 15 128GB", "256 GB", "5000 mAh") pass.
 */
const PLACEHOLDER = /\{\{\s*PRICE\s*:[^}]*\}\}/gi;

const CURRENCY =
  /[₦$£€¥₹]|\b(?:naira|kobo|NGN|USD|GBP|EUR|CAD|AUD|JPY|INR|BRL|ZAR|AED|KES|GHS|EGP|XAF|XOF|RWF|TZS|UGX|dollars?|pounds? sterling|euros?|cedis?|shillings?|rand|dirhams?|rupees?|yen)\b/i;
/** Any three capital letters right by a number reads as a currency code. */
const CODE_BY_NUMBER = /\d\s?[A-Z]{3}\b|\b[A-Z]{3}\s?\d/;
const COUNTS = String.raw`GB|TB|MB|mAh|Hz|W|mm|inch(?:es)?|px|kids?|children|years?|months?|days?|hours?|minutes?|people|friends?|wishes|gifts?|times`;
/**
 * A number of any size after price words, allowing a colon or a few small
 * words between ("yours for 50", "the price is 50", "your price: 50"),
 * checked before the year and size exemptions below.
 */
const PRICE_CONTEXT_NUMBER = new RegExp(
  String.raw`\b(?:for|at|only|just|pay|price|costs?|deal)\b[\s:,-]*(?:(?:is|of|be|will|would|just|only|now|at|for|it'?s|a)\s+){0,3}\d+(?:[.,]\d+)*\b(?!\s?(?:${COUNTS})\b)`,
  'i'
);
const SCALE_WORD = /\b(?:thousand|million|billion|grand|hundred)\b/i;
const SHORTHAND = /\b\d+(?:\.\d+)?\s?k\b/i;
const PERCENT = /\d\s?%|\b(?:per ?cent|percent)\b/i;
/** Digits of 1,000 or more, unless they are a size, a capacity or a year. */
const LARGE_NUMBER =
  /\b(?:\d{1,3}(?:,\d{3})+|\d{4,})(?:\.\d+)?\b(?!\s?(?:GB|TB|MB|mAh|Hz|W|mm|inch(?:es)?|px)\b)/gi;
const YEAR = /^(?:19|20)\d{2}$/;

/** A scale or shorthand stuck to a placeholder ("{{PRICE:x}}k") changes it. */
const PLACEHOLDER_SUFFIX = /\}\}\s?(?:k|m|bn|%)(?![a-z])/i;

export function containsSantaMoneyTalk(text: string): boolean {
  if (PLACEHOLDER_SUFFIX.test(text)) return true;
  const words = text.replace(PLACEHOLDER, ' ');
  if (
    CURRENCY.test(words) ||
    SCALE_WORD.test(words) ||
    SHORTHAND.test(words) ||
    PERCENT.test(words) ||
    CODE_BY_NUMBER.test(words) ||
    PRICE_CONTEXT_NUMBER.test(words)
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

/** Outside companies and the chat software: Santa must never name them. */
const OUTSIDE_NAMES =
  /\b(?:paystack|korapay|kuda|monnify|piggyvest|credit ?direct|flutterwave|opay|palmpay|moniepoint|chatwoot|stripe|paypal)\b/i;
/**
 * Words promising that a person will look. Only the store may say that, and
 * only once the chat is really with the team.
 */
const PERSON_PROMISE =
  /\b(?:ask|check with|pass(?:ing)?|hand(?:ing)?|send(?:ing)?|forward(?:ing)?)\b[^.!?]{0,40}\b(?:team|elf|elves|manager|boss|staff|human|a person|colleagues?)\b|\b(?:someone|a person|the team|an elf|my elves)\b[^.!?]{0,20}\b(?:will|would|is going to|are going to)\b[^.!?]{0,20}\b(?:reply|respond|get back|contact|call|look)\b/i;

export function santaNamesOutsideCompany(text: string): boolean {
  return OUTSIDE_NAMES.test(text);
}

export function santaPromisesAPerson(text: string): boolean {
  return PERSON_PROMISE.test(text);
}

/** True when Santa's words name an outside company or promise a person. */
export function santaWordsNeedAPerson(text: string): boolean {
  return santaNamesOutsideCompany(text) || santaPromisesAPerson(text);
}

/** Words accepting a deal ("deal", "it's yours", "your wish is granted"). */
const ACCEPTANCE =
  /\b(?:deal|it'?s yours|yours for|you can have it|granted|accepted|approved|agreed)\b/i;

export function santaAcceptsADeal(text: string): boolean {
  return ACCEPTANCE.test(text.replace(PLACEHOLDER, ' '));
}
