import z from 'zod';

export const verifiedCartAddSchema = z.strictObject({
  operationId: z.uuid(),
  merchantId: z.guid(),
  epoch: z.string().max(80).nullable(),
  createdAt: z.int().positive(),
  productId: z.guid(),
  slug: z.string().min(1).max(300),
  name: z.string().min(1).max(300),
  variantId: z.guid(),
  attributes: z.record(z.string().max(80), z.string().max(256)),
  condition: z.enum(['used', 'new', 'open_box', 'refurbished']).optional(),
  price: z.number().positive(),
  image: z.string().max(2048),
  binding: z
    .strictObject({ cartId: z.guid(), version: z.int().positive() })
    .nullable(),
});
