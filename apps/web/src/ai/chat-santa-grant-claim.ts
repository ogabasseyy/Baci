/**
 * Only an ACTION line the store has checked can grant a Santa price. A reply
 * that promises a price in words alone ("granted at ₦50,000") would mislead the
 * shopper, because the cart never honours it. This spots such a promise: a
 * sentence (or neighbouring pair) with a grant word and an amount, and no
 * negation or question.
 */
const GRANT_WORD =
  /\b(?:granted|grant(?:ing)?|approved?|accept(?:ed)?|deal|agreed?|it'?s yours|yours for|you can have it)\b/i;
const AMOUNT =
  /(?:₦|\bNGN\b|\bnaira\b|\$|£|€)\s?\d|\d[\d,.]*\s?(?:naira|NGN)\b|\b\d{1,3}(?:,\d{3})+\b|\b\d{3,}\b|₦\s?\d+/i;
const NEGATION =
  /\b(?:not|no|never|can'?t|cannot|won'?t|unable|isn'?t|couldn'?t|wouldn'?t)\b|naughty|\?/i;

/** Sentences one at a time and in neighbouring pairs ("₦40,000. Deal!"). */
function windows(text: string): string[] {
  const sentences = text.split(/(?<=[.!?])\s+|\n+/).filter(Boolean);
  return sentences.flatMap((sentence, index) => {
    const next = sentences[index + 1];
    return next ? [sentence, `${sentence} ${next}`] : [sentence];
  });
}

export function claimsUnverifiedSantaGrant(text: string): boolean {
  return windows(text).some(
    (window) =>
      GRANT_WORD.test(window) && AMOUNT.test(window) && !NEGATION.test(window)
  );
}
