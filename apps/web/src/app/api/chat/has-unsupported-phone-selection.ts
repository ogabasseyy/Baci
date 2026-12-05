import type { EkaetteProductSpecResult } from '@/ai/ekaette-product-research';
import {
  CLEAR_SHOPPING_BUDGET,
  normalizeCatalogModelPunctuation,
} from './fast-catalog-language';
import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';

const SHOPPING_REQUEST =
  /\b(?:show|sell|buy|carry|stock|price|cost|available|availability|cheaper|looking\s+for|i\s+(?:need|want)|how\s+much|do\s+you\s+have)\b/i;
const NEGATED_PHONE_OPTION =
  /\b(?:not(?:\s+(?:want|need|take|be|have|like))?|don['’]t\s+(?:want|need|show|like))\s+(?:(?:an?|the|in|with)\s+)*(?:brand[ -]new|new|used|open[ -]?box|unlocked|\d{1,4}\s*[gt]b|(?:(?:phantom|sierra|midnight|space|natural)\s+)?(?:black|blue|red|white|green|pink|purple|gray|grey|silver|gold|yellow|titanium)|colou?rs?\b(?=\s*[:=]))\b/i;
const CAPABILITY_WITHOUT =
  /\b(?:charge|work|function|run|operate|connect|boot|power on)\s+without\b/i;

export function requestsPhoneListingFacts(text: string): boolean {
  return SHOPPING_REQUEST.test(text);
}

function hasUnverifiedNetworkSelection(text: string) {
  if (!/\b(?:[45]g|lte)\b/i.test(text)) return false;
  const normalized = normalizeCatalogModelPunctuation(text);
  const named = matchOgabasseyPhoneModels(normalized);
  return Array.from(normalized.matchAll(/\b(?:[45]g|lte)\b/gi)).some(
    ({ index }) =>
      !named.some(({ start, end }) => index >= start && index < end)
  );
}

export function hasUnsupportedPhoneSelection(
  text: string,
  topic?: EkaetteProductSpecResult['topic']
) {
  const requirement = text.replace(CLEAR_SHOPPING_BUDGET, '');
  return (
    /\bbattery[ -]+health\b/i.test(text) ||
    /\b(?:factory[ -]+sealed|sealed[ -]+box|original[ -]+seal)\b/i.test(text) ||
    /\b(?:grade[ -]+[a-d]\b|(?:mint|excellent|good|fair|poor)\s+condition\b)/i.test(
      text
    ) ||
    /\b(?:single.sim|unlocked|wi.?fi.only|exclude|except|besides|other\s+than|refurbished)\b/i.test(
      requirement
    ) ||
    (/\bwithout\b/i.test(requirement) &&
      (SHOPPING_REQUEST.test(requirement) ||
        !CAPABILITY_WITHOUT.test(requirement))) ||
    NEGATED_PHONE_OPTION.test(text) ||
    (SHOPPING_REQUEST.test(text) &&
      (/\b(?:\d+\s*gb\s*(?:of\s+)?ram|(?:[1-9]|[12]\d|3[0-2])\s*gb\s*(?:of\s+)?memory)\b/i.test(
        text
      ) ||
        hasUnverifiedNetworkSelection(text) ||
        (topic === 'expandable storage support' &&
          !/\b(?:does|(?:can|will)\s+it)\b/i.test(text)))) ||
    (topic === 'SIM and eSIM support' &&
      !/\b(?:support\w*|compatible|work\w*|does|capable)\b/i.test(text))
  );
}
