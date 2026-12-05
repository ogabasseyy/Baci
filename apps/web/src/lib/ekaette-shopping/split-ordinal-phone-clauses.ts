const FIRST =
  /\b(?:the first|first (?:one|phone|model|option)|former|first(?=[\s.?!]*$))\b/i;
const SECOND =
  /\b(?:the second|second (?:one|phone|model|option)|latter|second(?=[\s.?!]*$))\b/i;

export function splitOrdinalPhoneClauses(
  text: string
): [string, string] | undefined {
  const first = FIRST.exec(text);
  const second = SECOND.exec(text);
  if (!first) return second ? ['', text] : undefined;
  if (!second) return [text, ''];
  const firstMentioned = first.index < second.index;
  const [earlier, later] = firstMentioned ? [first, second] : [second, first];
  const from = earlier.index + earlier[0].length;
  const separator = Array.from(
    text
      .slice(from, later.index)
      .matchAll(/[,;]\s*(?:(?:and|but|while)\b\s*)?|\b(?:and|but|while)\b/gi)
  ).at(-1);
  const before = text
    .slice(0, separator ? from + separator.index : later.index)
    .trim();
  const after = text
    .slice(
      separator ? from + separator.index + separator[0].length : later.index
    )
    .trim();
  return firstMentioned ? [before, after] : [after, before];
}
