import {
  SANTA_OFFER_LIFETIME_MS,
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

const explicitDealTerms =
  /\p{Sc}|\b(?:naira|kobo|dollars?|pounds?|euros?|ngn|usd|gbp|eur|free|discounts?|half[- ]price|cost price)\b|\b\d+(?:[.,]\d+)?\s*(?:%|k\b)/iu;
const productModelNumber =
  /\b(?:AirPods|Galaxy|iPad|iPhone|MacBook(?:\s+(?:Air|Pro))?|Pixel|PlayStation|Surface(?:\s+Pro)?)\s+\d{1,2}\b/giu;
const measurementOrQuantity =
  /\b\d+(?:[.,]\d+)*\s*(?:cm|mm|GB|TB|inches?|devices?|items?|units?|phones?|laptops?|tablets?|pieces?|days?|weeks?|months?|years?)\b/giu;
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
  return unqualifiedAmount.test(
    reply
      .replace(productModelNumber, ' ')
      .replace(measurementOrQuantity, ' ')
      .replace(calendarDate, ' ')
  );
}

export function buildSantaWishOfferReply(
  answer: SantaVerifiedAnswer,
  accept: string | null,
  now: number
) {
  const offersByProduct = new Map<string, ChatSantaOffer>();
  for (const offer of answer.offers) {
    const previous = offersByProduct.get(offer.productId);
    if (!previous || offer.grantedPrice < previous.grantedPrice) {
      offersByProduct.set(offer.productId, offer);
    }
  }
  // This deadline is for adding the offer. An accepted negotiated cart price
  // follows the cart's lifetime and is rechecked against live terms at checkout.
  const expiresAt = new Date(now + SANTA_OFFER_LIFETIME_MS).toISOString();
  const offers: SantaWishOffer[] = Array.from(
    offersByProduct.values(),
    (offer) => ({
      ...offer,
      expiresAt,
    })
  );
  const structured = accept
    ?.split(',')
    .some((value) => value.trim() === SANTA_WISH_OFFER_MEDIA_TYPE);
  let reply: string;
  if (offers.length === 0) {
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
    verifiedOffer: offers[0],
    contentType: structured
      ? SANTA_WISH_OFFER_MEDIA_TYPE
      : 'text/plain; charset=utf-8',
    body: structured ? JSON.stringify({ reply, offers }) : reply,
  };
}
