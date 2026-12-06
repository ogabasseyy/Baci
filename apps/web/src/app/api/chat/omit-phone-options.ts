import { ekaettePhoneOptionPatterns } from '@/config/ekaette-phone-option-patterns';
import { normalizePhoneStorageUnits } from './normalize-phone-storage-units';

export function omitPhoneOptions(text: string) {
  return normalizePhoneStorageUnits(text)
    .replace(ekaettePhoneOptionPatterns.storage, ' ')
    .replace(ekaettePhoneOptionPatterns.color, ' ')
    .replace(
      /\b(?:brand[ -]+new|new|like[ -]+new|used|pre[ -]?owned|second[ -]?hand|open[ -]?box)\b/gi,
      ' '
    );
}
