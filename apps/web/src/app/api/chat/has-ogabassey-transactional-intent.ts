import { NIGERIAN_STATES } from '@baci/shared/contracts';
import { getLocationStateAliasCandidates } from '@baci/shared/lib/location-state-aliases';

const CHECKOUT =
  /\b(?:cart|checkout|payments?|paid|cancel\w*|refund\w*|returns?|receipt|instal{1,2}ments?|add\s+(?:it|this|that|them|these|those|one))\b/i;
const PAYMENT_ACTION =
  /\b(?:pay\s+(?:small\s+small|cash|now|later|upfront|online|(?:by|via|through|using|with)(?=\s+\S)|on\s+(?:delivery|pickup)|(?:the|my|your)\s+(?:balance|bill|invoice))|(?:can|could|may|should|how\s+(?:do|can|should))\s+(?:i|we)\s+pay(?=\s*(?:[?!.]|$)))\b/i;
const STORE_WALLET =
  /\b(?:you|(?:the|your)\s+store|ogabassey)\s+(?:accept|take|support)\s+(?:apple|google|samsung)\s+pay\b/i;
const ORDER =
  /\b(?:(?:my|our|your|existing|previous|recent|current|cancelled|confirmed|pending|placed|place|track|check|find)\s+(?:(?:an?|the|my|your)\s+)?orders?|orders?\s+(?:number|reference|status|history|in\s+(?:my|your|the)\s+account)|order\s+(?:#\w+|\d+)|order\s+(?:me|it|this|that|one|an?)\b|(?:how\s+(?:do|can)|can|could)\s+(?:i|we)\s+order(?=\s*(?:[?!.]|$)))/i;
const MONEY_TRANSFER =
  /\b(?:bank\s+(?:account|details|transfer)\b|transfer(?:red|s)?\s+(?:\p{Sc}|ngn\b|funds?\b|money\b|payment\b|(?:the\s+)?(?:amount|balance)\b)|(?:by|via|through|using)\s+(?:a\s+)?transfer\b|(?:made|sent|received|confirm|verify)\s+(?:an?|the|my|your)\s+transfer\b|(?:can|could|may|should)\s+(?:i|we)\s+transfer(?=\s*(?:[?!.]|$)))/iu;
const PRODUCT_EXCHANGE =
  /\b(?:exchange\s+(?:policy|it|this|that|(?:my|your|the)\s+(?:phones?|iphones?|device|item|product|order)|(?:iphones?|phones?)\b)|(?:product|order|item|phone)\s+exchanges?)\b/i;
const SHIPPING_DETAILS =
  /\b(?:(?:shipping|delivery)\s+(?:options?|fees?|costs?|rates?|time|date|address|status|estimate|to)|tracking\s+(?:number|link|reference|code|status)|(?:my|your|our)\s+(?:parcel|package|shipment|delivery)|(?:track|trace|tracking)\s+(?:(?:my|your|our|the|this|that)\s+)?(?:orders?|parcel|package|shipment|delivery))\b/i;
const DELIVERY_QUESTION =
  /\b(?:(?:do|can|could|will|would)\s+(?:you|the store)\s+(?:ship|deliver)(?=\s*(?:[?!.]|$)|\s+(?:to|within|nationwide)\b)|(?:when\s+will|how\s+long\s+(?:until|before|will))\s+(?:it|they|my\s+(?:phone|order|item|parcel|package))\s+(?:arrive\w*|be\s+(?:delivered|shipped))\b)/i;
const DELIVERY_DESTINATIONS = NIGERIAN_STATES.flatMap(({ name }) =>
  getLocationStateAliasCandidates(name).map((alias) =>
    alias.replace(/\s+/g, '\\s+')
  )
).join('|');
const DELIVERY_SHORTHAND = new RegExp(
  String.raw`\b(?:${DELIVERY_DESTINATIONS})(?:\s+state)?\s+(?:(?:same[ -]day|next[ -]day)\s+)?(?:delivery|shipping)\b`,
  'i'
);

export function hasOgabasseyTransactionalIntent(text: string): boolean {
  return [
    CHECKOUT,
    PAYMENT_ACTION,
    STORE_WALLET,
    ORDER,
    MONEY_TRANSFER,
    PRODUCT_EXCHANGE,
    SHIPPING_DETAILS,
    DELIVERY_QUESTION,
    DELIVERY_SHORTHAND,
  ].some((pattern) => pattern.test(text));
}
