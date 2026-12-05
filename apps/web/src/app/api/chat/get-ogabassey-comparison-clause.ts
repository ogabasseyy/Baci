import type { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';

export function hasSharedPhoneComparisonOptions(text: string) {
  // “Compare both” chooses the operands. A separate “both” or “each” applies to their options.
  return /\b(?:both|each)\b/i.test(text.replace(/\bcompare\s+both\b/gi, ''));
}

export function getOgabasseyComparisonClause(
  text: string,
  [first, second]: ReturnType<typeof matchOgabasseyPhoneModels>,
  position: number
) {
  const between = text.slice(first.end, second.start);
  const separator =
    /\b(?:vs\.?|versus|against)\b/i.exec(between) ??
    [...between.matchAll(/\b(?:and|or|with|to)\b|,(?!\d)/gi)].at(-1);
  const boundary = separator ? first.end + separator.index : second.start;
  return position === 0 ? text.slice(0, boundary) : text.slice(boundary);
}
