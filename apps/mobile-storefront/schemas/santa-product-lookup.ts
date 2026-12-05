import { z } from 'zod';

const santaProductLookupResultSchema = z.object({
  has_variants: z.boolean().nullish(),
  id: z.string(),
  name: z.string(),
  price: z.number().finite().nonnegative(),
  max_discount_percentage: z.number().finite().nonnegative().nullish(),
  image: z.string().nullish(),
  manage_stock: z.boolean().nullish(),
  minimum_order_quantity: z.number().int().nonnegative().nullish(),
  slug: z.string().nullish(),
  stock: z.number().finite().nonnegative().nullish(),
});

export const santaProductLookupResponseSchema = z.object({
  currency: z.string().min(1).max(8).optional(),
  product: santaProductLookupResultSchema.nullable(),
});

export type SantaProductLookupResult = z.infer<
  typeof santaProductLookupResultSchema
>;
