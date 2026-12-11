import type { EkaetteProductSpecResult } from '@/ai/ekaette-product-research';
import { CLEAR_SHOPPING_BUDGET } from '@/config/clear-shopping-budget-pattern';
import { normalizeCatalogModelPunctuation } from './fast-catalog-language';
import { hasNegatedPhoneSelection } from './has-negated-phone-selection';
import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';
import { normalizePhoneStorageUnits } from './normalize-phone-storage-units';
import { readBatteryHealthIntent } from './read-battery-health-intent';
import { readPhoneStorageBounds } from './read-phone-storage-bounds';
import { requestsPhoneListingFacts } from './requests-phone-listing-facts';

const CAPABILITY_WITHOUT =
  /\b(?:charge|work|function|run|operate|connect|boot|power on)\s+without\b/i;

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
    readBatteryHealthIntent(text) === 'requirement' ||
    readPhoneStorageBounds(normalizePhoneStorageUnits(requirement)).size > 0 ||
    /\b(?:factory[ -]+sealed|sealed[ -]+box|original[ -]+seal)\b/i.test(text) ||
    /\b(?:grade[ -]+[a-d]\b|(?:mint|excellent|good|fair|poor)\s+condition\b)/i.test(
      text
    ) ||
    /\b(?:single.sim|unlocked|wi.?fi.only|exclude|except|besides|other\s+than|refurbished)\b/i.test(
      requirement
    ) ||
    (/\bwithout\b/i.test(requirement) &&
      (requestsPhoneListingFacts(requirement) ||
        !CAPABILITY_WITHOUT.test(requirement))) ||
    hasNegatedPhoneSelection(text) ||
    (requestsPhoneListingFacts(text) &&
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
