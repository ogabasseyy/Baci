const PRICE_SUBJECT =
  /^(?:please\s+)?(?:how\s+much\s+(?:(?:is|are|was|were)\s+|does\s+)|(?:(?:what(?:['’]s|\s+is)\s+)?(?:the\s+)?)?(?:price|cost)\s+(?:of|for)\s+)(.+)$/i;
const PHONE_REFERENT =
  /^(?:(?:the\s+)?(?:first|second|former|latter|cheaper)\b|(?:it|they|both|one)\b|(?:this|that|those|these)(?=\s*(?:$|[?.!,])|\s+(?:ones?|phones?|handsets?)\b)|(?:the\s+)?(?:(?:used|new|open[ -]box)\s+)?(?:phone|handset|one)\b|(?:the\s+)?\d+\s*[gt]b\b)/i;

const AVAILABILITY_SUBJECT =
  /^(?:please\s+)?(?:(?:is|are|was|were)\s+(.+?)\s+(?:available|in stock|sold out)\b|(?:do you (?:have|carry|sell|stock)|can i (?:get|buy))\s+(.+))/i;
const BARE_CONFIGURATION =
  /^(?:brand[ -]new|new|used|open[ -]box|unlocked|black|white|blue|pink|green|red|purple|silver|gold|gray|grey|any(?:thing)?)(?:\s+please)?[?.!]*$/i;

export function isUnrelatedPhoneDetailQuestion(text: string) {
  const availability = AVAILABILITY_SUBJECT.exec(text);
  const subject =
    PRICE_SUBJECT.exec(text)?.[1] ?? availability?.[1] ?? availability?.[2];
  return Boolean(
    subject &&
      !PHONE_REFERENT.test(subject) &&
      !BARE_CONFIGURATION.test(subject)
  );
}
