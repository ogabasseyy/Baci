import {
  SANTA_WISH_OFFER_MEDIA_TYPE,
  type SantaWishOffer,
} from '@baci/shared/lib/santa-wish-offer';
import {
  SANTA_NO_DEAL_REPLY,
  type SantaVerifiedAnswer,
} from '@/ai/chat-santa-offers';
import { formatAmountInCurrency } from '@/lib/resolve-merchant-currency';
import type { ChatSantaOffer } from '@/schemas/chat-santa-offer';

const LEGACY_OFFER_REPLY =
  'Santa found an offer for you. Open Santa on this store’s website to see the checkout price.';

const wordOnes = '(?:one|two|three|four|five|six|seven|eight|nine)';
const wordTeens =
  '(?:ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)';
const wordTens = '(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)';
const wordBelowHundred = `(?:${wordTens}(?:[-\\s]+${wordOnes})?|${wordTeens}|${wordOnes})`;
const wordHundredPlus = `(?:(?:a|${wordBelowHundred})\\s+hundred(?:(?:\\s+and)?\\s+${wordBelowHundred})?(?:\\s+(?:thousand|million))?|${wordBelowHundred}\\s+(?:thousand|million))`;

const explicitDealTerms =
  /\p{Sc}|\b(?:naira|kobo|dollars?|pounds?|euros?|ngn|usd|gbp|eur|free|discounts?|half[- ]price|cost price)\b|(?:^|[^\p{L}])(?:ngn|usd|gbp|eur)\s*\d|(?:^|[^\p{L}])n\d+(?:[.,]\d+)?|\b\d+(?:[.,]\d+)?\s*(?:%|k\b)|\b(?:percent|per\s+cent)\b|\b(?:half|quarter|third|fourth|fifth|tenth)\s+off\b|\b(?:take|knock|slash|cut|drop|give|shave)\b[^.?!\n]{0,30}\boff\b|\b(?:reduce|slash|lower|cut)\s+(?:the\s+)?price\b/iu;
const wordLargeAmount = new RegExp(`\\b${wordHundredPlus}\\b`, 'iu');
const wordShortPriceContext = new RegExp(
  `\\b(?:for|pay|costs?|price(?:\\s+is)?|offer(?:\\s+(?:is|you))?|can\\s+(?:do|make(?:\\s+that)?|give(?:\\s+you)?)|make\\s+that|how\\s+about|what\\s+about|maybe|would\\s+you\\s+take|final(?:\\s+would\\s+be|\\s+is)?|just|only)\\s+(?:just\\s+|only\\s+)?(?:${wordHundredPlus}|${wordBelowHundred})\\b`,
  'iu'
);
const productModelNumber =
  /\b(?:AirPods(?:\s+(?:Pro|Max))?|Apple\s+Watch(?:\s+(?:Series|Ultra|SE))?|Galaxy(?:\s+(?:Tab|Watch|Buds|Note|Fold|Flip))?|Honor(?:\s+(?:Magic|Pad|X))?|Infinix(?:\s+(?:Hot|Note|Zero|Smart|GT))?|iPad(?:\s+(?:Air|Mini|Pro))?|iPhone|MacBook(?:\s+(?:Air|Pro))?|Nintendo\s+Switch|Nokia|OnePlus(?:\s+(?:Nord|Pad|Open))?|Oppo(?:\s+(?:Find|Reno))?|Pixel(?:\s+(?:Pro|Fold|Watch|Buds))?|PlayStation|PS|Redmi(?:\s+(?:Note|Pad))?|Surface(?:\s+(?:Pro|Laptop|Go))?|Tecno(?:\s+(?:Camon|Spark|Phantom|Pova|Pop))?|Vivo(?:\s+[VYXT])?|Xiaomi(?:\s+(?:Pad|Mix))?)\s+\d{1,2}\b/giu;
const measurementOrQuantity =
  /\b\d+(?:[.,]\d+)*\s*(?:cm|mm|GB|TB|W|mAh|Hz|MP|inches?|devices?|items?|units?|phones?|laptops?|tablets?|pieces?|hours?|minutes?|mins?|days?|weeks?|months?|years?)\b/giu;
const wordMeasurementOrQuantity = new RegExp(
  `\\b(?:${wordHundredPlus}|${wordBelowHundred})\\s+(?:cm|mm|GB|TB|W|mAh|Hz|MP|inches?|devices?|items?|units?|phones?|laptops?|tablets?|pieces?|hours?|minutes?|mins?|seconds?|moments?|days?|weeks?|months?|years?|colors?|options?|models?|choices?)\\b`,
  'giu'
);
const month =
  '(?:January|February|March|April|May|June|July|August|September|October|November|December)';
const day = '(?:0?[1-9]|[12]\\d|3[01])(?:st|nd|rd|th)?';
const calendarDate = new RegExp(
  `\\b(?:${day}\\s+${month}|${month}\\s+${day})(?:,?\\s+20\\d{2})?\\b`,
  'giu'
);
const unqualifiedAmount =
  /\b\d+\b|\b(?:for|pay|costs?|price(?: is)?|offer(?: is)?|can do)\s+\d/iu;

function hasUnverifiedPrice(reply: string): boolean {
  if (explicitDealTerms.test(reply)) return true;

  // A bare number can be a checkout promise regardless of how Santa phrases
  // it. Ignore only numbers with recognizable non-price context.
  const stripped = reply
    .replace(productModelNumber, ' ')
    .replace(measurementOrQuantity, ' ')
    .replace(wordMeasurementOrQuantity, ' ')
    .replace(calendarDate, ' ');
  return (
    unqualifiedAmount.test(stripped) ||
    wordLargeAmount.test(stripped) ||
    wordShortPriceContext.test(stripped)
  );
}

export function acceptsSantaWishOffers(accept: string | null): boolean {
  return (
    accept?.split(',').some((value) => {
      const [mediaType, ...parameters] = value.split(';');
      return (
        mediaType?.trim().toLowerCase() === SANTA_WISH_OFFER_MEDIA_TYPE &&
        !parameters.some((parameter) =>
          /^q\s*=\s*0(?:\.0*)?$/i.test(parameter.trim())
        )
      );
    }) ?? false
  );
}

export async function buildSantaWishOfferReply(
  answer: SantaVerifiedAnswer,
  accept: string | null,
  issue: (offers: ChatSantaOffer[]) => Promise<SantaWishOffer[]>
) {
  const offersByProduct = new Map<string, ChatSantaOffer>();
  for (const offer of answer.offers) {
    const previous = offersByProduct.get(offer.productId);
    if (!previous || offer.grantedPrice < previous.grantedPrice) {
      offersByProduct.set(offer.productId, offer);
    }
  }
  const structured = acceptsSantaWishOffers(accept);
  const verified = Array.from(offersByProduct.values());
  // The database owns issuance time and expiry. Plain-text clients cannot
  // acquire offers, so they don't create grants or receive actionable prices.
  const offers = structured && verified.length ? await issue(verified) : [];
  let reply: string;
  if (verified.length === 0) {
    reply =
      !answer.reply.trim() || hasUnverifiedPrice(answer.reply)
        ? SANTA_NO_DEAL_REPLY
        : answer.reply;
  } else if (structured) {
    reply = offers
      .map(({ name, grantedPrice, currency }) => {
        const price = formatAmountInCurrency(grantedPrice, currency, {
          maximumFractionDigits: 2,
          minimumFractionDigits: Number.isInteger(grantedPrice) ? 0 : 2,
        });
        return `Santa's price for ${name} is ${price}.`;
      })
      .join('\n');
  } else {
    reply = LEGACY_OFFER_REPLY;
  }
  return {
    reply,
    verifiedOffer: verified[0],
    contentType: structured
      ? SANTA_WISH_OFFER_MEDIA_TYPE
      : 'text/plain; charset=utf-8',
    body: structured ? JSON.stringify({ reply, offers }) : reply,
  };
}
