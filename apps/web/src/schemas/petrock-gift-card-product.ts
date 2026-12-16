import { z } from 'zod';

export const petrockGiftCardProductSchema = z.object({
  data: z.object({
    currency: z.literal('USD'),
    product: z.object({
      name: z.string(),
      availability: z.literal('in-stock'),
      price: z.union([z.number(), z.string()]),
      fields: z.tuple([
        z.object({ name: z.literal('Quantity'), type: z.literal('quantity') }),
      ]),
    }),
  }),
});
