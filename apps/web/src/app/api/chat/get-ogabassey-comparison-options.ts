import type { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';
import { parsePhoneOptions } from './ogabassey-phone-options';

export function getOgabasseyComparisonOptions(
  text: string,
  [first, second]: ReturnType<typeof matchOgabasseyPhoneModels>,
  position: number
) {
  const between = text.slice(first.end, second.start);
  const separator =
    /\b(?:vs\.?|versus|against)\b/i.exec(between) ??
    /\b(?:and|or|with|to)\b|,/i.exec(between);
  const boundary = separator ? first.end + separator.index : second.start;
  return parsePhoneOptions(
    position === 0 ? text.slice(0, boundary) : text.slice(boundary)
  );
}
