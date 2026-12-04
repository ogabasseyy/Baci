import z from 'zod';

export const MAX_PRODUCT_SLUG_LENGTH = 255;

// Keep legacy HTTP thumbnails decodable. Native clients render a placeholder
// for insecure images while preserving the rest of the product card.
const httpImageUrlSchema = z.url({ protocol: /^https?$/ }).max(2_048);

export const productSchema = z
  .object({
    condition: z.string().max(120).nullable().optional(),
    minimumOrderQuantity: z.number().int().positive().nullable().optional(),
    availableConditions: z
      .array(z.string().max(120))
      .max(20)
      .nullable()
      .optional(),
    hasConditionOffers: z.boolean().nullable().optional(),
    variantModel: z.string().max(120).nullable().optional(),
    brand: z.string().trim().min(1).max(120).nullable(),
    category: z.string().trim().min(1).max(120).nullable(),
    description: z.string().trim().max(320).nullable(),
    hasVariants: z.boolean(),
    id: z.string().trim().min(1).max(128),
    imageUrl: httpImageUrlSchema.nullable(),
    manageStock: z.boolean(),
    name: z.string().trim().min(1).max(200),
    price: z.number().finite().nonnegative().max(1_000_000_000_000),
    quantity: z.number().int().min(1).max(99).optional(),
    slug: z.string().trim().min(1).max(MAX_PRODUCT_SLUG_LENGTH).nullable(),
    stock: z.number().int().nonnegative().nullable(),
  })
  .strict();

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

export const responseSchema = z
  .object({
    events: z.array(eventSchema).max(3),
    text: z.string().trim().min(1).max(100_000),
    version: z.literal(1),
  })
  .strict();
