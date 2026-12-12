import {
  checkedSantaOfferSchema,
  SANTA_MAX_OFFER_NAME_LENGTH,
  SANTA_MAX_OFFERS,
} from '@baci/shared/lib/santa-wish-offer';
import type { z } from 'zod';

/** Key under which verified Santa offers ride on the outgoing chat message. */
export const CHAT_SANTA_OFFERS_KEY = 'baci_santa_offers';
export const CHAT_SANTA_MAX_OFFERS = SANTA_MAX_OFFERS;
/** Catalog names can be longer than an offer carries. */
export const CHAT_SANTA_MAX_NAME_LENGTH = SANTA_MAX_OFFER_NAME_LENGTH;
/**
 * The chat widget's product card offers "Add to cart" only for slugs of this
 * shape (no dots), so Santa grants a price on no other product.
 */
export const CHAT_SANTA_CARD_SLUG_PATTERN =
  /^[a-zA-Z0-9_]+(?:-[a-zA-Z0-9_]+)*$/;

/**
 * A negotiated price the server has checked against the catalog price and the
 * product's maximum discount. Only offers that passed are ever attached.
 */
export const chatSantaOfferSchema = checkedSantaOfferSchema;

export type ChatSantaOffer = z.infer<typeof chatSantaOfferSchema>;
