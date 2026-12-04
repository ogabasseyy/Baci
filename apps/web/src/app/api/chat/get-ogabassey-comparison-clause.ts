import type { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';

export function getOgabasseyComparisonClause(
  text: string,
  [first, second]: ReturnType<typeof matchOgabasseyPhoneModels>,
  position: number
) {
  const between = text.slice(first.end, second.start);
  const separator =
    /\b(?:vs\.?|versus|against)\b/i.exec(between) ??
    [...between.matchAll(/\b(?:and|or)\b|,(?!\d)/gi)].at(-1) ??
    [...between.matchAll(/\b(?:with|to)\b/gi)].at(-1);
  const boundary = separator ? first.end + separator.index : second.start;
  return position === 0 ? text.slice(0, boundary) : text.slice(boundary);
}
