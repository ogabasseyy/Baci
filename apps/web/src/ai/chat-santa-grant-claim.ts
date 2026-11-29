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

/** Sentences one at a time and in neighbouring pairs ("₦40,000. Deal!"). */
function windows(text: string): string[] {
  const sentences = text.split(/(?<=[.!?])\s+|\n+/).filter(Boolean);
  return sentences.flatMap((sentence, index) => {
    const next = sentences[index + 1];
    return next ? [sentence, `${sentence} ${next}`] : [sentence];
  });
}

/** Amounts written in a sentence: with a currency, or 3+ digits / separators. */
const SPOKEN_AMOUNT =
  /(?:₦|\bNGN\s?|\$|£|€)\s?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)|\b((?:\d{1,3}(?:,\d{3})+|\d{3,})(?:\.\d+)?)\b(?![A-Za-z])(?!\s?(?:GB|TB|MB|mAh|Hz|W|mm|inch(?:es)?)\b)/gi;

/** A bare year ("2027") with no currency is not a price. */
const BARE_YEAR = /^(?:19|20)\d{2}$/;

function spokenAmounts(text: string): number[] {
  return Array.from(text.matchAll(SPOKEN_AMOUNT)).flatMap((match) => {
    if (match[2] && BARE_YEAR.test(match[2])) return [];
    const raw = match[1] ?? match[2] ?? '';
    return [Number.parseFloat(raw.replace(/,/g, ''))];
  });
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
  return windows(text).some(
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

/** True when the text names an amount other than the allowed ones. */
export function mentionsOtherAmounts(
  text: string,
  allowedAmounts: readonly number[]
): boolean {
  const allowed = new Set(allowedAmounts.map(cents));
  return spokenAmounts(text).some((amount) => !allowed.has(cents(amount)));
}
