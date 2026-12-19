import { ekaettePhoneOptionPatterns } from '@/config/ekaette-phone-option-patterns';
import { normalizePhoneStorageUnits } from './normalize-phone-storage-units';

export function omitPhoneOptions(text: string) {
  return omitPhoneConditions(
    normalizePhoneStorageUnits(text)
      .replace(ekaettePhoneOptionPatterns.storage, ' ')
      .replace(ekaettePhoneOptionPatterns.color, ' ')
  );
}
export function omitPhoneConditions(text: string) {
  return text.replace(
    /\b(?:brand[ -]+new|new|like[ -]+new|used|pre[ -]?owned|second[ -]?hand|open[ -]?box)\b/gi,
    ' '
  );
}
