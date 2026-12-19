const COMPARISON_REFERENCE =
  /\b(?:(than|to|with|vs\.?|versus|over|against)\s+(?:it|that|this|the first|the second|former|latter)|(?:it|that|this|the first|the second|former|latter)(?:\s+one)?\s+(?:compare\s+)?(?:than|to|with|vs\.?|versus|over|against))\b/i;
export const COMPARISON_REQUEST =
  /\b(?:compare|comparison|versus|vs|better|cheaper|difference|between|over|against)\b/i;

export function getReferencedPhoneComparisonClauses(
  text: string
): [string, string] | undefined {
  if (!COMPARISON_REQUEST.test(text)) return;
  const match = COMPARISON_REFERENCE.exec(text);
  if (!match) return;
  const namedComesFirst = Boolean(match[1]);
  const boundary = match.index + (namedComesFirst ? 0 : match[0].length);
  const before = text.slice(0, boundary);
  const after = text.slice(boundary);
  return namedComesFirst ? [after, before] : [before, after];
}
