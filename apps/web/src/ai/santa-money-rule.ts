/**
 * Finds money in what a shopper wrote, so a person takes any wish with money
 * and no store-checked price. It looks for money-like content only, so model names and sizes ("iPhone 15 128GB", "256 GB", "5000 mAh") pass.
 */
const CURRENCY =
  /[₦₵$£€¥₹]|\b(?:naira|kobo|NGN|USD|GBP|EUR|CAD|AUD|JPY|INR|BRL|ZAR|AED|KES|GHS|EGP|XAF|XOF|RWF|TZS|UGX|dollars?|pounds? sterling|euros?|cedis?|shillings?|rand|dirhams?|rupees?|yen)\b/i;
/**
 * Other currency codes right by a number ("50 CHF", "NGN50"). A listed set, so
 * model names such as "15 PRO" or "PS5 PRO" are not money.
 */
const CODES =
  'NGN|USD|GBP|EUR|CAD|AUD|JPY|INR|BRL|ZAR|AED|KES|GHS|EGP|XAF|XOF|RWF|TZS|UGX|CHF|CNY|RMB|SAR|QAR|KWD|SEK|NOK|DKK|NZD|HKD|SGD|MYR|IDR|THB|PHP|PKR|PLN|MXN|ZMW|MAD|ETB';
const CODE_BY_NUMBER = new RegExp(
  String.raw`\d\s?(?:${CODES})\b|\b(?:${CODES})\s?\d`
);
const COUNTS = String.raw`GB|TB|MB|mAh|Hz|W|mm|inch(?:es)?|px|kids?|children|years?|months?|days?|hours?|minutes?|people|friends?|wishes|gifts?|times|options?|choices?`;
const SMALL_WORDS = 'two|three|four|five|six|seven|eight|nine';
const LARGE_WORDS =
  'ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety';
/** Digits, or a written-out number from ten up ("fifty", "twenty-five"). */
const AMOUNT = String.raw`(?:\d+(?:[.,]\d+)*|(?:${LARGE_WORDS})(?:[\s-](?:one|${SMALL_WORDS}))?(?![\s-](?:one|${SMALL_WORDS})\b))`;
/** "Yours for five": small written numbers count only after the price itself. */
const SMALL_WORD_PRICE = new RegExp(
  String.raw`\b(?:yours for|price|costs?|pay)\b[\s:,-]*(?:(?:is|just|only|of|be|a)\s+){0,3}(?:one|${SMALL_WORDS})\b(?!\s?(?:of|${COUNTS})\b)`,
  'i'
);
/**
 * A number of any size after price words, allowing a colon or a few small
 * words between ("yours for 50", "the price is 50", "your price: 50"),
 * checked before the year and size exemptions below.
 */
const PRICE_CONTEXT_NUMBER = new RegExp(
  String.raw`\b(?:for|at|only|just|pay|price|costs?|deal)\b[\s:,-]*(?:(?:is|of|be|will|would|just|only|now|at|for|it'?s|a)\s+){0,3}${AMOUNT}\b(?!\s?(?:${COUNTS})\b)`,
  'i'
);
/**
 * The same after offer and budget words ("I offer 50", "my budget is 50",
 * "I only have 50"), or before them ("50 is my budget"). "Have" and "got"
 * need two digits, so "I only have 1 phone" is left alone.
 */
const OFFER_CONTEXT_NUMBER = new RegExp(
  String.raw`(?:\b(?:offer(?:s|ed|ing)?|budget|spend(?:ing)?|afford|giv(?:e|ing))\b[\s:,-]*(?:(?:you|santa|me|is|of|be|only|just|up|to|about|around|like|under|max|maximum|at)\s+){0,4}${AMOUNT}|\b(?:can|could|will|would|do) (?:you|u) (?:do|take|accept)(?: it)?(?: (?:at|for))? (?:\d{2,}(?:[.,]\d+)*|(?:${LARGE_WORDS}))|\b(?:i|we)(?:'?ve)?(?: only| just)? (?:have|got)(?: only| just)? \d{2,}(?:[.,]\d+)*)\b(?!\s?(?:${COUNTS})\b)|\b\d+(?:[.,]\d+)*\s+(?:is\s+)?(?:my|the)\s+(?:(?:final|last|best|max)\s+)?(?:offer|budget)\b`,
  'i'
);
/** "A million", not counted things ("a hundred books", "a million children"). */
const SCALE_WORD =
  /\b(?:thousand|million|billion|grand|hundred)\b(?!\s+(?:of\s+)?(?!(?:is|as|was|plus|bucks|bills|notes)\b)(?:children|people|[a-z]+s)\b)/i;
/** "My budget is five", "would you take five?": not "offer one prayer". */
const SMALL_WORD_OFFER = new RegExp(
  String.raw`\b(?:offer(?:ing)?|budget|(?:can|could|will|would|do) (?:you|u) (?:do|take|accept))(?:\s+(?:is|of|just|only))*\s+(?:one|${SMALL_WORDS})(?=\s*(?:$|[?.!,;]|for\b|only\b))`,
  'i'
);
/** "50k", "2m", "1.5bn", "3mn", "2 mil": money shorthands (not "5G", "M2"). */
const SHORTHAND = /\b\d+(?:\.\d+)?\s?(?:k|m|mn|mil|bn|b)\b/i;
const PERCENT = /\d\s?%|\b(?:per ?cent|percent)\b/i;
/** A percentage is money only beside price words ("100% healthy" is not). */
const PERCENT_CONTEXT =
  /\b(?:off|discount|price|costs?|pay|sav(?:e|ing)s?|cheap(?:er)?|less|reduc(?:e|ed|tion)|remove|slash|knock|deal|deposit|upfront|down ?payment|interest|take|offer)\b/i;
/** Or asked for on its own: "10% abeg", "5%?". */
const BARE_PERCENT =
  /^\W*\d+(?:\.\d+)?\s?(?:%|per ?cent\b)\s*(?:please|pls|abeg|for me)?\W*$/i;

const isMoneyPercent = (text: string) =>
  text
    .split(/(?<=[!?\n])|(?<=\.)(?!\d)/)
    .some(
      (sentence) =>
        PERCENT.test(sentence) &&
        (PERCENT_CONTEXT.test(sentence) || BARE_PERCENT.test(sentence.trim()))
    );
/** Digits of 1,000 or more, unless they are a size, a capacity or a year. */
const LARGE_NUMBER =
  /\b(?:\d{1,3}(?:,\d{3})+|\d{4,})(?:\.\d+)?\b(?!\s?(?:GB|TB|MB|mAh|Hz|W|mm|inch(?:es)?|px)\b)/gi;
const YEAR = /^(?:19|20)\d{2}$/;

/** Phones type curly apostrophes; the rules are written with straight ones. */
const plain = (text: string) => text.replace(/[‘’]/g, "'");

export function containsSantaMoneyTalk(message: string): boolean {
  const text = plain(message);
  if (
    OFFER_CONTEXT_NUMBER.test(text) ||
    SMALL_WORD_PRICE.test(text) ||
    SMALL_WORD_OFFER.test(text) ||
    CURRENCY.test(text) ||
    SCALE_WORD.test(text) ||
    SHORTHAND.test(text) ||
    isMoneyPercent(text) ||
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

/** Claims about savings or a price compared with another. */
const SAVINGS =
  /\b(?:you(?:'ll| will)? save(?! (?:my|your|our|the|this|that|their|his|her)\b)|savings|half[- ]?(?:price|off)|(?:less|lower) than (?:usual|normal)|below the (?:usual|normal|original|listed)|knock(?:ed|ing)?\b[^.!?]{0,20}\boff|off the price|reduced price|better price)\b/i;

export function mentionsSantaDealTerms(text: string): boolean {
  return DEAL_TERMS.test(plain(text)) || SAVINGS.test(plain(text));
}
