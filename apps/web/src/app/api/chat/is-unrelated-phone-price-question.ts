const PRICE_SUBJECT =
  /^(?:please\s+)?(?:how\s+much\s+(?:(?:is|are|was|were)\s+|does\s+)|(?:(?:what(?:['’]s|\s+is)\s+)?(?:the\s+)?)?(?:price|cost)\s+(?:of|for)\s+)(.+)$/i;
const PHONE_REFERENT =
  /^(?:(?:the\s+)?(?:first|second|former|latter|cheaper)\b|(?:it|they|both|one)\b|(?:this|that|those|these)(?=\s*(?:$|[?.!,])|\s+(?:ones?|phones?|handsets?)\b)|(?:the\s+)?(?:(?:used|new|open[ -]box)\s+)?(?:phone|handset|one)\b|(?:the\s+)?\d+\s*[gt]b\b)/i;

export function isUnrelatedPhonePriceQuestion(text: string) {
  const subject = PRICE_SUBJECT.exec(text)?.[1];
  return Boolean(subject && !PHONE_REFERENT.test(subject));
}
