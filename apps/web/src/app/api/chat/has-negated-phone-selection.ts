import { isPhoneOptionExcluded } from './is-phone-option-excluded';

const OPTION =
  /\b(?:brand[ -]new|new|used|open[ -]?box|unlocked|\d{1,4}\s*[gt]b|(?:(?:phantom|sierra|midnight|space|natural)\s+)?(?:black|blue|red|white|green|pink|purple|gray|grey|silver|gold|yellow|titanium)|colou?rs?(?=\s*[:=]))\b/gi;

export function hasNegatedPhoneSelection(text: string) {
  return Array.from(text.matchAll(OPTION)).some(({ index }) =>
    isPhoneOptionExcluded(text.slice(0, index))
  );
}
