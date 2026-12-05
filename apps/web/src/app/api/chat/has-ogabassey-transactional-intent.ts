const CHECKOUT_OR_FULFILLMENT =
  /\b(?:cart|checkout|payments?|paid|pay|cancel\w*|refund\w*|returns?|receipt|tracking|track|shipping|parcel|package|arriv\w*|deliver\w*|instal{1,2}ments?|add\s+(?:it|this|that|them|these|those|one))\b/i;
const ORDER =
  /\b(?:(?:my|our|your|existing|previous|recent|current|cancelled|confirmed|pending|placed|place|track|check|find)\s+(?:(?:an?|the|my|your)\s+)?orders?|orders?\s+(?:number|reference|status|history|in\s+(?:my|your|the)\s+account)|order\s+#?\d+|order\s+(?:me|it|this|that|one|an?)\b|(?:how\s+(?:do|can)|can|could)\s+(?:i|we)\s+order(?=\s*(?:[?!.]|$)))/i;
const MONEY_TRANSFER =
  /\b(?:bank\s+(?:account|details|transfer)\b|transfer(?:red|s)?\s+(?:\p{Sc}|ngn\b|funds?\b|money\b|payment\b|(?:the\s+)?(?:amount|balance)\b)|(?:by|via|through|using)\s+(?:a\s+)?transfer\b|(?:made|sent|received|confirm|verify)\s+(?:an?|the|my|your)\s+transfer\b|(?:can|could|may|should)\s+(?:i|we)\s+transfer(?=\s*(?:[?!.]|$)))/iu;
const PRODUCT_EXCHANGE =
  /\b(?:exchange\s+(?:policy|it|this|that|(?:my|your|the)\s+(?:phones?|iphones?|device|item|product|order)|(?:iphones?|phones?)\b)|(?:product|order|item|phone)\s+exchanges?)\b/i;

export function hasOgabasseyTransactionalIntent(text: string): boolean {
  return [
    CHECKOUT_OR_FULFILLMENT,
    ORDER,
    MONEY_TRANSFER,
    PRODUCT_EXCHANGE,
  ].some((pattern) => pattern.test(text));
}
