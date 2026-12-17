import { isPhoneOptionExcluded } from './is-phone-option-excluded';
import { NEW_PHONE_CONDITION } from './new-phone-condition-pattern';

const OPTION =
  /\b(?:used|open[ -]?box|unlocked|\d{1,4}\s*[gt]b|(?:(?:phantom|sierra|midnight|space|natural)\s+)?(?:black|blue|red|white|green|pink|purple|gray|grey|silver|gold|yellow|titanium)|colou?rs?(?=\s*[:=]))\b/gi;

export function negatedPhoneSelections(text: string) {
  return [
    ...text.matchAll(OPTION),
    ...text.matchAll(NEW_PHONE_CONDITION),
  ].filter(({ index }) => isPhoneOptionExcluded(text.slice(0, index)));
}

export function hasNegatedPhoneSelection(text: string) {
  return negatedPhoneSelections(text).length > 0;
}
