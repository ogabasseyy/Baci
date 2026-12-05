import { ekaettePhoneOptionPatterns } from '@/config/ekaette-phone-option-patterns';

const LOWER_OR_UPPER =
  /\b(?:at (?:least|most)|(?:no|not) (?:less|more) than|up to|more than|less than|above|below|under|over|from|between|(?:minimum|maximum)(?: of)?)\s*$/i;
const SECOND_ENDPOINT =
  /(?:\b(?:between|from)\s+\d+(?:\.\d+)?\s*(?:[gt]b)?\s+(?:and|to|through)\s+|\b\d+(?:\.\d+)?\s*[gt]b\s*(?:[-–]|\b(?:to|through)\b)\s*)$/i;
const AFTER_STORAGE =
  /^(?:\s*\+(?=\s*(?:[?.!,;]|storage\b|$))|\s+(?:or|and)\s+(?:more|less|higher|lower|above|below)\b|\s+(?:minimum|maximum)\b|\s*(?:[-–]|\b(?:to|through)\b)\s*\d+(?:\.\d+)?\s*[gt]b\b)/i;

export function readPhoneStorageBounds(storageText: string): Set<number> {
  const endpoints = new Set<number>();
  for (const match of storageText.matchAll(
    ekaettePhoneOptionPatterns.storage
  )) {
    const before = storageText.slice(0, match.index);
    const after = storageText.slice(match.index + match[0].length);
    if (
      LOWER_OR_UPPER.test(before) ||
      SECOND_ENDPOINT.test(before) ||
      AFTER_STORAGE.test(after)
    )
      endpoints.add(match.index);
  }
  return endpoints;
}
