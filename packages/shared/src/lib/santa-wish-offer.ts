export const SANTA_WISH_OFFER_MEDIA_TYPE =
  'application/vnd.baci.santa-offer+json';
export const SANTA_OFFER_LIFETIME_MS = 24 * 60 * 60 * 1000;

export {
  checkedSantaOfferSchema,
  SANTA_MAX_OFFER_NAME_LENGTH,
  SANTA_MAX_OFFERS,
  type SantaWishOffer,
  santaWishOfferReplySchema,
} from '../schemas/santa-wish-offer';
