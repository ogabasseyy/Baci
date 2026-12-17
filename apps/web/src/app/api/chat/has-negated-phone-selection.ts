import { ekaettePhoneOptionPatterns } from '@/config/ekaette-phone-option-patterns';
import { isPhoneOptionExcluded } from './is-phone-option-excluded';
import {
  NEW_PHONE_CONDITION,
  USED_CONDITION,
} from './new-phone-condition-pattern';
import { normalizePhoneStorageUnits } from './normalize-phone-storage-units';

const OPTION =
  /\b(?:used|open[ -]?box|unlocked|\d{1,4}\s*[gt]b|(?:(?:phantom|sierra|midnight|space|natural)\s+)?(?:black|blue|red|white|green|pink|purple|gray|grey|silver|gold|yellow|titanium)|colou?rs?(?=\s*[:=]))\b/gi;

// One scan preserves the outer alias rather than matching an inner word
// independently (for example, "new" inside a used-condition label).
const SELECTION = new RegExp(
  [
    USED_CONDITION.source,
    NEW_PHONE_CONDITION.source,
    ekaettePhoneOptionPatterns.color.source,
    ekaettePhoneOptionPatterns.storage.source,
    OPTION.source,
  ].join('|'),
  'gi'
);

export function negatedPhoneSelections(text: string) {
  return Array.from(text.matchAll(SELECTION)).filter(({ index }) =>
    isPhoneOptionExcluded(text.slice(0, index))
  );
}

export function hasNegatedPhoneSelection(text: string) {
  return negatedPhoneSelections(normalizePhoneStorageUnits(text)).length > 0;
}
