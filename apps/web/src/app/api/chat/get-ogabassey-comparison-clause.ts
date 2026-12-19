import type { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';

export function getOgabasseyComparisonClause(
  text: string,
  [first, second]: ReturnType<typeof matchOgabasseyPhoneModels>,
  position: number
) {
  const between = text.slice(first.end, second.start);
  const separator = comparisonSeparator(between);
  const boundary = separator ? first.end + separator.index : second.start;
  return position === 0 ? text.slice(0, boundary) : text.slice(boundary);
}

export function comparisonSeparator(between: string) {
  return (
    /\b(?:vs\.?|versus|against)\b/i.exec(between) ??
    [...between.matchAll(/\b(?:and|or|with|to)\b|,(?!\d)/gi)].at(-1)
  );
}
