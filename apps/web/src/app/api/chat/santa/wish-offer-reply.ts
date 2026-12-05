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

// Without a verified offer we can still converse, but the model must not
// quote an amount, expose deal terms, or promise a free product.
const unverifiedTerms =
  /\p{Sc}|\b(?:naira|kobo|dollars?|pounds?|euros?|ngn|usd|gbp|eur|free|discounts?|half[- ]price|cost price)\b|\b\d{1,3}(?:[,.]\d{3})+\b|\b\d{4,}\b|\b\d+(?:[.,]\d+)?\s*(?:%|k\b)|\b(?:for|pay|costs?|price(?: is)?|offer(?: is)?|can do)\s+\d/iu;

// A short standalone amount or a numeric proposal can be a price even without
// a currency, including when a shopper-facing qualifier follows. Preserve
// numbers with product, capacity, quantity or date words, such as "128 GB".
const unverifiedShortPrice =
  /^\s*\d+(?:[.,]\d+)?\s*[?!.]?\s*$|\b(?:how about|what about|maybe|would you take|could you do|make it)\s+(?:(?:just|only)\s+)?\d+(?:[.,]\d+)?(?:\s+(?:each|instead|then))?(?![.,]\d)(?=\s*(?:[?!.,;]|$)|\s+(?:if|when|for)\b)/iu;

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
      !answer.reply.trim() ||
      unverifiedTerms.test(answer.reply) ||
      unverifiedShortPrice.test(answer.reply)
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
