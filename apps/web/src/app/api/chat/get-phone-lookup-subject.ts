const PRICE_SUBJECT =
  /^(?:please\s+)?(?:how\s+much\s+(?:(?:is|are|was|were)\s+|does\s+)|(?:(?:what(?:['’]s|\s+is)\s+)?(?:the\s+)?)?(?:price|cost)\s+(?:of|for)\s+)(.+)$/i;
const AVAILABILITY_SUBJECT =
  /^(?:please\s+)?(?:(?:is|are|was|were)\s+(.+?)\s+(?:available|in stock|sold out)\b|(?:do you (?:have|carry|sell|stock)|can i (?:get|buy))\s+(.+))/i;
const DIRECT_SHOPPING_SUBJECT =
  /^(?:please\s+)?(?:show(?:\s+me)?|find\s+me|(?:i(?:'m| am)\s+)?looking\s+for)\s+(.+)/i;
const POSTFIX_DETAIL_SUBJECT =
  /^(?!(?:what|how|is|are|do|can|does|which)\b)(.+?)\s+(?:price|cost|availability|(?:in\s+)?stock|specs?|specifications|details)(?:\s+please)?[?.!]*$/i;

export function getPhoneLookupSubject(text: string) {
  const price = PRICE_SUBJECT.exec(text)?.[1];
  if (price) {
    const value = /^(?:please\s+)?how much does\b/i.test(text)
      ? price.replace(/\s+cost[.!?\s]*$/i, '')
      : price;
    return { kind: 'price', value } as const;
  }
  const availability = AVAILABILITY_SUBJECT.exec(text);
  const stockSubject = availability?.[1] ?? availability?.[2];
  if (stockSubject)
    return { kind: 'availability', value: stockSubject } as const;
  const direct = DIRECT_SHOPPING_SUBJECT.exec(text)?.[1];
  if (direct) return { kind: 'direct', value: direct } as const;
  const postfix = POSTFIX_DETAIL_SUBJECT.exec(text)?.[1];
  return postfix ? ({ kind: 'postfix', value: postfix } as const) : null;
}
