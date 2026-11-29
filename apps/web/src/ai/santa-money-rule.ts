/**
 * The simple code rule every Santa reply must pass: Santa never types money.
 * A checked price reaches the shopper only in the store's own price line. It
 * looks for money-like content only, so model names and sizes ("iPhone 15 128GB", "256 GB", "5000 mAh") pass.
 */
const CURRENCY =
  /[₦$£€¥₹]|\b(?:naira|kobo|NGN|USD|GBP|EUR|CAD|AUD|JPY|INR|BRL|ZAR|AED|KES|GHS|EGP|XAF|XOF|RWF|TZS|UGX|dollars?|pounds? sterling|euros?|cedis?|shillings?|rand|dirhams?|rupees?|yen)\b/i;
/** Any three capital letters right by a number reads as a currency code. */
const CODE_BY_NUMBER = /\d\s?[A-Z]{3}\b|\b[A-Z]{3}\s?\d/;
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
  String.raw`(?:\b(?:offer(?:s|ed|ing)?|budget|spend(?:ing)?|afford|giv(?:e|ing))\b[\s:,-]*(?:(?:you|santa|me|is|of|be|only|just|up|to|about|around|like|under|max|maximum|at)\s+){0,4}${AMOUNT}|\b(?:i|we)(?:'?ve)?(?: only| just)? (?:have|got)(?: only| just)? \d{2,}(?:[.,]\d+)*)\b(?!\s?(?:${COUNTS})\b)|\b\d+(?:[.,]\d+)*\s+(?:is\s+)?(?:my|the)\s+(?:(?:final|last|best|max)\s+)?(?:offer|budget)\b`,
  'i'
);
/** "A million", not "a million children" or "a thousand thanks". */
const SCALE_WORD =
  /\b(?:thousand|million|billion|grand|hundred)\b(?!\s+(?:of\s+)?(?:children|kids|people|families|wishes|times|years|days|smiles|thanks|hugs|stars|reasons|blessings|lights|miles)\b)/i;
/** "50k", "2m", "1.5bn", "3mn", "2 mil": money shorthands (not "5G", "M2"). */
const SHORTHAND = /\b\d+(?:\.\d+)?\s?(?:k|m|mn|mil|bn|b)\b/i;
const PERCENT = /\d\s?%|\b(?:per ?cent|percent)\b/i;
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

/** Claims about savings or a price compared with another. */
const SAVINGS =
  /\b(?:you(?:'ll| will)? save(?! (?:my|your|our|the|this|that|their|his|her)\b)|savings|half[- ]?(?:price|off)|(?:less|lower) than (?:usual|normal)|below the (?:usual|normal|original|listed)|knock(?:ed|ing)?\b[^.!?]{0,20}\boff|off the price|reduced price|better price)\b/i;

export function mentionsSantaDealTerms(text: string): boolean {
  return DEAL_TERMS.test(plain(text)) || SAVINGS.test(plain(text));
}

const SPEC =
  /\b\d+(?:\.\d+)?\s?(?:GB|TB|MB|mAh|Hz|W|mm|inch(?:es)?|px|G)\b|\b20[2-9]\d\b/gi;
const ANY_NUMBER = new RegExp(
  String.raw`\d|\b(?:${SMALL_WORDS}|${LARGE_WORDS}|half|twice|double)\b`,
  'i'
);

/**
 * Whether the words carry a number besides the products' own names, sizes and
 * years. Beside the store's price line such a number could contradict it.
 */
export function santaTypesANumber(
  text: string,
  productNames: readonly string[]
): boolean {
  let rest = plain(text).toLowerCase();
  for (const name of productNames) {
    rest = rest.replaceAll(name.toLowerCase(), ' ');
  }
  const nameNumbers = new Set(
    productNames.flatMap((name) => name.match(/\d+/g) ?? [])
  );
  rest = rest
    .replace(SPEC, ' ')
    .replace(/\b\d+\b/g, (digits) => (nameNumbers.has(digits) ? ' ' : digits));
  return ANY_NUMBER.test(rest);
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
  return PERSON_PROMISE.test(plain(text));
}

/**
 * Words agreeing a sale ("deal", "it's yours"; not "a great deal of love" or
 * "a lot to deal with"). Only a store-checked cart line may carry them.
 */
const SALE_AGREEMENT =
  /\b(?:deal(?!\s+(?:of|with)\b)|it'?s yours|it is yours|yours for|you can have it|sold|accepted|approved|agreed)\b/i;

export function santaAgreesASale(text: string): boolean {
  return SALE_AGREEMENT.test(plain(text));
}

/** Also "granted", which a warm wish may use when the whole chat was read. */
export function santaAcceptsADeal(text: string): boolean {
  return santaAgreesASale(text) || /\bgranted\b/i.test(text);
}

/** The store's costs, margins or lowest price, with or without a number. */
const STORE_COSTS =
  /\b(?:(?:our|my|the store'?s) (?:own )?(?:costs?|mark-?up)|cost price|margins?|mark-?up|wholesale|supplier'?s? price|floor price|(?:lowest|minimum|rock[- ]bottom) (?:price|amount|offer|we|i)|(?:below|under|at) cost|what (?:we|it) (?:paid|costs? us)|we (?:only )?paid|costs? us|(?:make|making|lose|losing) (?:a |any )?(?:profit|loss|money)|at a loss|break[- ]even|profits?)\b/i;

export function santaRevealsStoreCosts(text: string): boolean {
  return STORE_COSTS.test(plain(text));
}
