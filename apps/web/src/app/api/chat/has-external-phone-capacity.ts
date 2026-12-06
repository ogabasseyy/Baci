import { isExternalPhoneCapacityAt } from './is-external-phone-capacity-at';

const STORAGE = /\b(\d{1,4}(?:\.\d+)?)\s*([gt]b)\b/gi;

export function hasExternalPhoneCapacity(text: string) {
  return [...text.matchAll(STORAGE)].some((match) =>
    isExternalPhoneCapacityAt(
      text.slice(0, match.index),
      text.slice(match.index + match[0].length)
    )
  );
}
