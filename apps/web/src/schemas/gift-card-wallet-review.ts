import { z } from 'zod';

export const giftCardWalletReviewSchema = z.object({
  productId: z.string().regex(/^\d{1,16}$/),
});
