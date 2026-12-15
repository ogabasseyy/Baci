// Matches volatile imported copy such as "current listed price is NGN 2,500,000"
// and ranges like "the current listed price is ₦100 - 200". The prefix
// capture preserves sentence and HTML tag boundaries, currency handles NGN/₦/N
// variants, range separators cover -, –, —, and "to". The second pattern covers
// imported rich text where only the price amount is wrapped by inline tags.
const LISTED_PRICE_SENTENCE_PREFIX_REGEX_PART = '(^|[.!?]\\s+|\\s+|>)';
const LISTED_PRICE_AMOUNT_REGEX_PART =
  '(?:NGN|₦|N)?\\s*[\\d,.]+(?:\\s*(?:-|–|—|to)\\s*(?:NGN|₦|N)?\\s*[\\d,.]+)?';
const VOLATILE_LISTED_PRICE_SENTENCE_REGEX = new RegExp(
  `${LISTED_PRICE_SENTENCE_PREFIX_REGEX_PART}(?:the\\s+)?current\\s+listed\\s+price\\s+is\\s+${LISTED_PRICE_AMOUNT_REGEX_PART}\\s*\\.?(?=\\s|<|$)`,
  'gi'
);
const INLINE_FORMATTING_TAG_NAME_REGEX_PART =
  '(?:a|b|code|em|i|mark|s|small|span|strong|u)';
const INLINE_FORMATTING_OPEN_TAGS_REGEX_PART = `(?:<${INLINE_FORMATTING_TAG_NAME_REGEX_PART}\\b[^>]*>\\s*)+`;
const INLINE_FORMATTING_CLOSE_TAGS_REGEX_PART = `(?:\\s*</${INLINE_FORMATTING_TAG_NAME_REGEX_PART}>)+`;
const VOLATILE_INLINE_FORMATTED_LISTED_PRICE_SENTENCE_REGEX = new RegExp(
  `${LISTED_PRICE_SENTENCE_PREFIX_REGEX_PART}(?:the\\s+)?current\\s+listed\\s+price\\s+is\\s+${INLINE_FORMATTING_OPEN_TAGS_REGEX_PART}${LISTED_PRICE_AMOUNT_REGEX_PART}${INLINE_FORMATTING_CLOSE_TAGS_REGEX_PART}\\s*\\.?(?=\\s|<|$)`,
  'gi'
);
const VOLATILE_LIVE_AVAILABILITY_BOILERPLATE_REGEX = new RegExp(
  `${LISTED_PRICE_SENTENCE_PREFIX_REGEX_PART}confirm\\s+(?:selected\\s+variant\\s+price,\\s*colou?r,\\s*storage,\\s*device\\s+condition,\\s*and\\s+)?live\\s+availability\\s+before\\s+(?:checkout|buying|purchase|ordering)\\s*\\.?(?=\\s|<|$)`,
  'gi'
);
const MULTIPLE_HORIZONTAL_WHITESPACE_REGEX = /[^\S\r\n]{2,}/g;
const HORIZONTAL_SPACE_BEFORE_SENTENCE_PUNCTUATION_REGEX = /[^\S\r\n]+([.!?])/g;

function preserveSentenceBoundary(
  match: string,
  prefix: string,
  offset: number,
  source: string
): string {
  // Keep the ">" boundary so HTML-wrapped copy remains valid, for example
  // "<p>Current listed price is NGN 100.</p>" becomes "<p></p>".
  if (/^\s*$/.test(prefix)) {
    return '';
  }

  // When a removed sentence stood immediately before a closing tag (e.g.
  // "<p>Fast charging. Confirm live availability before checkout.</p>"),
  // trim only the prefix's trailing horizontal space so inline HTML runs like
  // "<strong>USB-C </strong>charging" elsewhere in the copy stay intact.
  const remainder = source.slice(offset + match.length);
  if (remainder.startsWith('</')) {
    return prefix.replace(/[^\S\r\n]+$/, '');
  }

  return prefix;
}

export function stripVolatileProductPriceSentences(
  value: string | null | undefined
): string {
  if (typeof value !== 'string' || value.length === 0) {
    return '';
  }

  return value
    .replace(/&(?:nbsp|#0*160|#x0*a0);/gi, ' ')
    .replace(
      VOLATILE_INLINE_FORMATTED_LISTED_PRICE_SENTENCE_REGEX,
      preserveSentenceBoundary
    )
    .replace(VOLATILE_LISTED_PRICE_SENTENCE_REGEX, preserveSentenceBoundary)
    .replace(
      VOLATILE_LIVE_AVAILABILITY_BOILERPLATE_REGEX,
      preserveSentenceBoundary
    )
    .replace(MULTIPLE_HORIZONTAL_WHITESPACE_REGEX, ' ')
    .replace(HORIZONTAL_SPACE_BEFORE_SENTENCE_PUNCTUATION_REGEX, '$1')
    .trim();
}
