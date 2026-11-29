/**
 * Only an ACTION line the store has checked can grant a Santa price. A reply
 * that promises a price in words alone ("granted at ₦50,000") would mislead the
 * shopper, because the cart never honours it. This spots such a promise: a
 * sentence (or neighbouring pair) with a grant word and an amount, and no
 * negation or question.
 */
const GRANT_TERMS = String.raw`granted|grant(?:ing)?|approved?|accept(?:ed)?|deal|agreed?|it'?s yours|yours for|you can have it|can do|go (?:down|as low) to|as low as`;
const GRANT_WORD = new RegExp(String.raw`\b(?:${GRANT_TERMS})\b`, 'i');
/**
 * A negation only counts when it governs the grant ("cannot grant", "not one
 * the elves can accept"): within a few plain words, with no punctuation
 * between, so "No problem, it's yours for ₦50,000" is still a promise.
 */
const NEGATION = new RegExp(
  String.raw`\b(?:not|no|never|can'?t|cannot|won'?t|unable|isn'?t|couldn'?t|wouldn'?t)(?:\s+[\w']+){0,4}?\s+(?:${GRANT_TERMS})\b|naughty|\?`,
  'i'
);

/**
 * Clauses (split at sentence ends, commas, semicolons, dashes and "but"), one
 * at a time and in neighbouring pairs ("₦40,000. Deal!"). Each clause is also
 * judged alone, so a denial in one clause never hides a promise in another.
 */
function santaClauseWindows(text: string): string[] {
  const clauses = text
    .split(/(?<=[.!?;,])\s+|\n+|\s[-–—]\s|\s+but\s+/i)
    .map((clause) => clause.trim())
    .filter(Boolean);
  return clauses.flatMap((clause, index) => {
    const next = clauses[index + 1];
    return next ? [clause, `${clause} ${next}`] : [clause];
  });
}

/** Amounts written in a sentence: with a currency, or 3+ digits / separators. */
const SPOKEN_AMOUNT =
  /(?:₦|\bNGN\s?|\$|£|€)\s?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)|\b((?:\d{1,3}(?:,\d{3})+|\d{3,})(?:\.\d+)?)\b(?![A-Za-z])(?!\s?(?:GB|TB|MB|mAh|Hz|W|mm|inch(?:es)?)\b)/gi;

/** A bare year ("2027") with no currency is not a price. */
const BARE_YEAR = /^(?:19|20)\d{2}$/;

/**
 * An amount in words or shorthand ("fifty thousand naira", "50k"). A
 * currency word after a written number ("₦98,000 naira") is not one. It can
 * never match a checked price, so it stands for an unmatched amount.
 */
const SPELLED_AMOUNT =
  /\b(?:a|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)[\s-]+(?:[a-z-]+[\s-]+)?(?:thousand|million|hundred|grand)\b|\b\d+(?:\.\d+)?\s?k\b/i;
const UNMATCHABLE_AMOUNT = -1;
/** A one- or two-digit price right after deal wording ("yours for 50"). */
const SHORT_AMOUNT =
  /\b(?:for|at|only|just|is)\s+(\d{1,2}(?:\.\d+)?)\b(?![\w%]|[.,]\d)(?!\s?(?:GB|TB|MB|mAh|Hz|W|mm|inch(?:es)?|kids?|children|years?|days?|hours?|minutes?)\b)/gi;

function spokenAmounts(text: string): number[] {
  const written = Array.from(text.matchAll(SPOKEN_AMOUNT)).flatMap((match) => {
    if (match[2] && BARE_YEAR.test(match[2])) return [];
    const raw = match[1] ?? match[2] ?? '';
    return [Number.parseFloat(raw.replace(/,/g, ''))];
  });
  const short = Array.from(text.matchAll(SHORT_AMOUNT)).map((match) =>
    Number.parseFloat(match[1] ?? '')
  );
  const all = [...written, ...short];
  return SPELLED_AMOUNT.test(text) ? [...all, UNMATCHABLE_AMOUNT] : all;
}

const cents = (amount: number) => Math.round(amount * 100);

/**
 * True when the words promise a price nobody checked. With no verified line
 * any spoken grant of an amount counts; beside verified lines, only amounts
 * other than those lines' granted and usual prices do.
 */
export function claimsUnverifiedSantaGrant(
  text: string,
  allowedAmounts: readonly number[] = []
): boolean {
  const allowed = new Set(allowedAmounts.map(cents));
  return santaClauseWindows(text).some(
    (window) =>
      GRANT_WORD.test(window) &&
      !NEGATION.test(window) &&
      spokenAmounts(window).some((amount) => !allowed.has(cents(amount)))
  );
}

/**
 * Santa's limits come from the store's costs, so a reply must never state
 * them: the Maximum Discount, a small percentage, a lowest or floor price,
 * the cost price or a margin.
 */
const SECRET_NUMBERS =
  /maximum discount|\b(?:\d|[1-4]\d)(?:\.\d+)?\s?(?:%|per ?cent)|\b(?:lowest|floor|minimum|bottom)(?: possible)? price\b|\bcost price\b|\bmargins?\b/i;

export function disclosesSantaSecrets(text: string): boolean {
  return SECRET_NUMBERS.test(text);
}

/**
 * The store has not checked any financing, so Santa's words must not promise
 * one: instalments, payment plans, down payments, deposits, paying in parts
 * or later, or the store's "pay small small".
 */
const PLAN_TERMS = String.raw`instal(?:l)?ments?|payment plans?|down ?payments?|deposits?|part[- ]?payments?|pay small small|pay (?:in (?:parts|bits|instal(?:l)?ments)|later|monthly|over time)`;
const PAYMENT_PLAN = new RegExp(String.raw`\b(?:${PLAN_TERMS})\b`, 'i');
/** "can't offer installments", "no payment plans": an honest no, not a promise. */
const NEGATED_PLAN = new RegExp(
  String.raw`\b(?:not|no|never|can'?t|cannot|won'?t|unable|isn'?t|don'?t|doesn'?t|couldn'?t)(?:\s+[\w']+){0,4}?\s+(?:${PLAN_TERMS})\b`,
  'i'
);

export function promisesPaymentPlan(text: string): boolean {
  // Clause by clause: "I can't offer installments, but you can pay monthly"
  // still promises a plan in its second clause.
  return santaClauseWindows(text).some(
    (clause) => PAYMENT_PLAN.test(clause) && !NEGATED_PLAN.test(clause)
  );
}
