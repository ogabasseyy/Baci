const REPLACEMENT_PART =
  /\breplacement\s+(?:screen|display|battery|housing|glass)\b/i;
const CATALOG_PART =
  /\b(?:(?:lcd|oled|amoled|touch)\s+(?:screen|display)|(?:screen|display)\s+assembly|digitizer|back\s+glass|(?:screen|battery|housing)\s+(?:assembly\s+)?(?:for|compatible\s+with))\b/i;
const PART_AFTER_MODEL = /^[\s:–—-]+(?:screen|battery|housing)\b/i;
const PART_PURCHASE = /\b(?:buy|sell|carry|order|stock|price|how much)\b/i;
const SPEC_QUESTION = /^\s*(?:does|what|which|can|how good)\b/i;

export function isOgabasseyPhonePart(text: string, catalogModelEnd?: number) {
  return (
    REPLACEMENT_PART.test(text) ||
    (catalogModelEnd === undefined &&
      CATALOG_PART.test(text) &&
      (PART_PURCHASE.test(text) || !SPEC_QUESTION.test(text))) ||
    (catalogModelEnd !== undefined &&
      (CATALOG_PART.test(text) ||
        PART_AFTER_MODEL.test(text.slice(catalogModelEnd))))
  );
}
