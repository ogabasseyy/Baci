/**
 * The simple code rule every Santa reply must pass: Santa never types money.
 * A checked price reaches the shopper only in the store's own price line. It
 * looks for money-like content only, so model names and sizes ("iPhone 15 128GB", "256 GB", "5000 mAh") pass.
 */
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
/** "50k", "2m", "1.5bn", "3mn", "2 mil": money shorthands (not "5G", "M2"). */
const SHORTHAND = /\b\d+(?:\.\d+)?\s?(?:k|m|mn|mil|bn|b)\b/i;
const PERCENT = /\d\s?%|\b(?:per ?cent|percent)\b/i;
/** Digits of 1,000 or more, unless they are a size, a capacity or a year. */
const LARGE_NUMBER =
  /\b(?:\d{1,3}(?:,\d{3})+|\d{4,})(?:\.\d+)?\b(?!\s?(?:GB|TB|MB|mAh|Hz|W|mm|inch(?:es)?|px)\b)/gi;
const YEAR = /^(?:19|20)\d{2}$/;

export function containsSantaMoneyTalk(text: string): boolean {
  if (
    CURRENCY.test(text) ||
    SCALE_WORD.test(text) ||
    SHORTHAND.test(text) ||
    PERCENT.test(text) ||
    CODE_BY_NUMBER.test(text) ||
    PRICE_CONTEXT_NUMBER.test(text)
  ) {
    return true;
  }
  return Array.from(text.matchAll(LARGE_NUMBER)).some(
    (match) => !YEAR.test(match[0])
  );
}

/**
 * Words about a price change, paying in parts or getting it free ("it's
 * free", "on the house"; not "feel free"). With no number they are not money,
 * but the store has checked no such deal, so a person should look.
 */
const DEAL_TERMS =
  /\b(?:instal(?:l)?ments?|payment plans?|down ?payments?|deposits?|part[- ]?payments?|pay small small|pay (?:later|monthly|in (?:parts|bits))|layaway|(?:split|spread)(?: up)?(?: the)? (?:payment|cost|price|bill)s?|pay (?:over|weekly|bit by bit|in installments)|discount(?:s|ed)?|cheaper|price (?:drop|cut))\b|\b(?:(?:it'?s|is|for|totally|completely|absolutely|100%)\s+free|free (?:of charge|delivery|shipping|gift)|no charge|(?:at|for) no (?:extra )?cost|on the house|won'?t cost (?:you )?(?:a thing|anything|a kobo|a penny)|costs? (?:you )?nothing|for nothing|zero cost|gratis|complimentary)\b/i;

export function mentionsSantaDealTerms(text: string): boolean {
  return DEAL_TERMS.test(text);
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

/** Words accepting a deal ("deal", "it's yours", "your wish is granted"). */
const ACCEPTANCE =
  /\b(?:deal|it'?s yours|yours for|you can have it|granted|accepted|approved|agreed)\b/i;

export function santaAcceptsADeal(text: string): boolean {
  return ACCEPTANCE.test(text);
}
