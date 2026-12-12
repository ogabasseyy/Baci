import { z } from 'zod';

export const SANTA_WISH_OFFER_MEDIA_TYPE =
  'application/vnd.baci.santa-offer+json';
export const SANTA_OFFER_LIFETIME_MS = 24 * 60 * 60 * 1000;
export const SANTA_MAX_OFFERS = 3;
export const SANTA_MAX_OFFER_NAME_LENGTH = 200;

export const checkedSantaOfferSchema = z.object({
  productId: z.string().min(1),
  slug: z.string().min(1),
  name: z.string().min(1).max(SANTA_MAX_OFFER_NAME_LENGTH),
  catalogPrice: z.number().positive(),
  grantedPrice: z.number().nonnegative(),
  currency: z.string().min(1).max(8),
});

const santaWishOfferSchema = checkedSantaOfferSchema.extend({
  expiresAt: z.string().datetime(),
  santaOfferId: z.uuid().optional(),
});

export const santaWishOfferReplySchema = z.object({
  reply: z.string().min(1),
  offers: z.array(santaWishOfferSchema).max(SANTA_MAX_OFFERS),
});

export type SantaWishOffer = z.infer<typeof santaWishOfferSchema>;
