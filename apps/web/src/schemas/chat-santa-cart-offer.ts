import { z } from 'zod';

/**
 * Santa's verified price for the item a shopper just added from chat.
 * `cartVersion` is the saved cart that contains the add: the page applies the
 * price only once it shows at least that version.
 */
export const chatSantaCartOfferSchema = z.object({
  productId: z.string().min(1).max(64),
  grantedPrice: z.number().positive(),
  cartVersion: z.number().int().nonnegative(),
});

export type ChatSantaCartOffer = z.infer<typeof chatSantaCartOfferSchema>;
