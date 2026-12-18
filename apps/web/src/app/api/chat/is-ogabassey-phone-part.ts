import { normalizeCatalogModelPunctuation } from './fast-catalog-language';
import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';

const REPLACEMENT_PART =
  /\breplacement\s+(?:screen|display|battery|housing|glass)\b/i;
const CATALOG_PART =
  /\b(?:(?:lcd|oled|amoled|touch)\s+(?:screen|display)|(?:screen|display)\s+assembly|digitizer|back\s+glass|(?:screen|battery|housing)\s+(?:assembly\s+)?(?:for|compatible\s+with))\b/i;
const PART_AFTER_MODEL = /^[\s:–—-]+(?:screen|display|battery|housing)\b/i;
const PART_PURCHASE = /\b(?:buy|sell|carry|order|stock|price|how much)\b/i;
const SPEC_QUESTION = /^\s*(?:does|what|which|can|how good)\b/i;
const NAMED_PART = /^[\s:-]+(?:screen|display|battery|housing|back\s+glass)\b/i;
const LEADING_PART_PURCHASE =
  /\b(?:how much (?:is|are|for)|(?:price|cost) (?:of|for)|(?:buy|sell|carry|order)|do you have)\b/i;
const TRAILING_PART_PURCHASE = /^(?:price|cost|in stock|available)\b/i;

function isNamedPartPurchase(text: string) {
  const normalized = normalizeCatalogModelPunctuation(text);
  return matchOgabasseyPhoneModels(normalized).some(({ start, end }) => {
    const part = NAMED_PART.exec(normalized.slice(end));
    if (!part) return false;
    const tail = normalized.slice(end + part[0].length).trim();
    return (
      TRAILING_PART_PURCHASE.test(tail) ||
      (/^[?!.]*$/.test(tail) &&
        LEADING_PART_PURCHASE.test(normalized.slice(0, start)))
    );
  });
}

export function isOgabasseyPhonePart(text: string, catalogModelEnd?: number) {
  return (
    REPLACEMENT_PART.test(text) ||
    (catalogModelEnd === undefined &&
      (isNamedPartPurchase(text) ||
        (CATALOG_PART.test(text) &&
          (PART_PURCHASE.test(text) || !SPEC_QUESTION.test(text))))) ||
    (catalogModelEnd !== undefined &&
      (CATALOG_PART.test(text) ||
        PART_AFTER_MODEL.test(text.slice(catalogModelEnd))))
  );
}
