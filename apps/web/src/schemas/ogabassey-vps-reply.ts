import { z } from 'zod';
export const vpsCardReference = z.strictObject({
  id: z.guid(),
  variantId: z.guid().nullable(),
});
export const ogabasseyVpsReplySchema = z.strictObject({
  merchantId: z.guid(),
  text: z.string().trim().min(1).max(2400),
  products: z
    .array(
      z.strictObject({
        id: z.guid(),
        slug: z
          .string()
          .max(180)
          .regex(/^[a-z0-9][a-z0-9_-]*$/),
        variantId: z.guid().nullable(),
        price: z.number().positive().finite().nullable(),
      })
    )
    .max(3),
});
