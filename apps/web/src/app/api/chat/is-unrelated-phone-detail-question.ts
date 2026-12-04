const PRICE_SUBJECT =
  /^(?:please\s+)?(?:how\s+much\s+(?:(?:is|are|was|were)\s+|does\s+)|(?:(?:what(?:['’]s|\s+is)\s+)?(?:the\s+)?)?(?:price|cost)\s+(?:of|for)\s+)(.+)$/i;
const PHONE_REFERENT =
  /^(?:(?:the\s+)?(?:first|second|former|latter|cheaper)\b|(?:it|they|both|one)\b|(?:this|that|those|these)(?=\s*(?:$|[?.!,])|\s+(?:ones?|phones?|handsets?)\b)|(?:the\s+)?(?:(?:used|new|open[ -]box|unlocked)\s+)?(?:phones?|handsets?|ones?)\b|(?:the\s+)?\d+\s*[gt]b\b)/i;

const AVAILABILITY_SUBJECT =
  /^(?:please\s+)?(?:(?:is|are|was|were)\s+(.+?)\s+(?:available|in stock|sold out)\b|(?:do you (?:have|carry|sell|stock)|can i (?:get|buy))\s+(.+))/i;
const BARE_CONFIGURATION =
  /^(?:(?:in|a|an|the)\s+)?(?:brand[ -]new|new|used|open[ -]box|unlocked|black|white|blue|pink|green|red|purple|silver|gold|gray|grey|any(?:thing)?)(?:\s+ones?)?(?:\s+please)?[?.!]*$/i;
const DIRECT_SHOPPING_SUBJECT =
  /^(?:please\s+)?(?:show(?:\s+me)?|find\s+me|(?:i(?:'m| am)\s+)?looking\s+for)\s+(.+)/i;
const DIRECT_REFINEMENT =
  /^(?:more|(?:(?:some|more|other|the|available)\s+)?(?:options?|choices?|specs?|details?|storage|colou?rs?|photos?|pictures?))(?:\s+please)?[?.!]*$/i;

export function isUnrelatedPhoneDetailQuestion(text: string) {
  const availability = AVAILABILITY_SUBJECT.exec(text);
  const direct = DIRECT_SHOPPING_SUBJECT.exec(text)?.[1];
  const subject =
    PRICE_SUBJECT.exec(text)?.[1] ??
    availability?.[1] ??
    availability?.[2] ??
    direct;
  return Boolean(
    subject &&
      !PHONE_REFERENT.test(subject) &&
      !BARE_CONFIGURATION.test(subject) &&
      !(
        direct &&
        (DIRECT_REFINEMENT.test(direct) ||
          direct
            .split(/\s*,\s*(?:(?:and|or)\s+)?|\s+(?:and|or)\s+/i)
            .every((value) => BARE_CONFIGURATION.test(value)))
      )
  );
}
