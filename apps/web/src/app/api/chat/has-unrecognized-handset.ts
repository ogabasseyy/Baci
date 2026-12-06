import { normalizeCatalogModelPunctuation } from './fast-catalog-language';
import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';

const BRANDED_HANDSET =
  /\b(?:tecno|infinix|itel|xiaomi|redmi|realme|oppo|oneplus|vivo|huawei|honor|nokia|hmd|motorola|moto|nothing(?:\s+phone)?|sony\s+xperia|asus\s+(?:zenfone|rog))\s+(?:[a-z]{1,15}[ -]+){0,2}[a-z]{0,6}[ -]*\d{1,4}[a-z]{0,3}\b/gi;
const BRANDED_NAME =
  /\b(?:tecno|infinix|itel|xiaomi|redmi|realme|oppo|oneplus|vivo|huawei|nokia|hmd|motorola|moto|nothing\s+phone|sony\s+xperia|asus\s+(?:zenfone|rog))(?=\s+\p{L})/giu;
const SAMSUNG_SHORTHAND =
  /\b[samf]\d{2}[se]?\b\+?(?!\s+(?:bionic|chip(?:set)?|processor)\b)/gi;

export function hasUnrecognizedHandset(text: string) {
  const normalized = normalizeCatalogModelPunctuation(text);
  const candidates = [
    ...normalized.matchAll(BRANDED_HANDSET),
    ...normalized.matchAll(BRANDED_NAME),
    ...normalized.matchAll(SAMSUNG_SHORTHAND),
  ];
  if (!candidates.length) return false;
  const supported = matchOgabasseyPhoneModels(normalized);
  return candidates.some(
    (candidate) =>
      !supported.some(
        ({ start, end }) =>
          start <= candidate.index &&
          end >= candidate.index + candidate[0].length
      )
  );
}
