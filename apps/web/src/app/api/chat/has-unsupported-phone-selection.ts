import type { EkaetteProductSpecResult } from '@/ai/ekaette-product-research';
import { normalizeCatalogModelPunctuation } from './fast-catalog-language';
import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';

const SHOPPING_REQUEST =
  /\b(?:show|sell|buy|carry|stock|price|available|looking\s+for|i\s+(?:need|want)|how\s+much\s+is|do\s+you\s+have)\b/i;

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
  return (
    /\b(?:single.sim|unlocked|wi.?fi.only|exclude|except|without|not|refurbished)\b/i.test(
      text.replace(/\bor\s+not(?=\s*(?:[?.,!]|$))/gi, '')
    ) ||
    (SHOPPING_REQUEST.test(text) &&
      (/\b(?:\d+\s*gb\s*(?:of\s+)?ram|(?:[1-9]|[12]\d|3[0-2])\s*gb\s*(?:of\s+)?memory)\b/i.test(
        text
      ) ||
        hasUnverifiedNetworkSelection(text))) ||
    (topic === 'SIM and eSIM support' &&
      !/\b(?:support\w*|compatible|work\w*|does|capable)\b/i.test(text))
  );
}
