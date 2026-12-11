import z from 'zod';
import { MAX_PRODUCT_SLUG_LENGTH } from '../constants/max-product-slug-length';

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
    selection: z
      .object({
        variant_id: z.guid().optional(),
        storage: z.string().trim().min(1).max(120).optional(),
        capacity: z.string().trim().min(1).max(120).optional(),
        color: z.string().trim().min(1).max(120).optional(),
        colour: z.string().trim().min(1).max(120).optional(),
        condition: z.enum(['new', 'used', 'open_box']).optional(),
      })
      .strict()
      .optional(),
    slug: z.string().trim().min(1).max(MAX_PRODUCT_SLUG_LENGTH).nullable(),
    stock: z.number().int().nonnegative().nullable(),
  })
  .strict();
