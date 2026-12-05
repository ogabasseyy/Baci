import z from 'zod';
import { productSchema } from './storefront-agent-ui-product';

export const eventSchema = z.discriminatedUnion('type', [
  z
    .object({
      intent: z.enum(['discover', 'details', 'recommend', 'add_to_cart']),
      products: z.array(productSchema).min(1).max(6),
      title: z.string().trim().min(1).max(80),
      type: z.literal('present_products'),
    })
    .strict(),
]);
