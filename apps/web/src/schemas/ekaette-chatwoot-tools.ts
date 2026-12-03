import { z } from 'zod';
import { ekaetteSpecTopics } from './chat-auto-reply';

export const searchCatalogToolInputSchema = z.object({
  query: z
    .string()
    .trim()
    .max(120)
    .describe('Singular product or brand search query (e.g. "iPhone 15")'),
  category: z
    .enum(['smartphones', 'laptops', 'tablets', 'accessories'])
    .optional()
    .describe('Optional category filter'),
  minPrice: z
    .number()
    .nonnegative()
    .optional()
    .describe('Minimum price in store currency'),
  maxPrice: z
    .number()
    .positive()
    .optional()
    .describe('Maximum price in store currency'),
});

export const getProductVariantsToolInputSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .describe('Exact product slug from the catalog'),
});

export const getDeliveryEstimateToolInputSchema = z.object({
  state: z
    .string()
    .trim()
    .min(2)
    .max(100)
    .describe('Nigerian destination state (e.g. "Lagos", "Abuja", "Oyo")'),
  subtotal: z
    .number()
    .nonnegative()
    .optional()
    .describe('Optional order value in store currency for tiered rates'),
});

export const lookupManufacturerSpecsToolInputSchema = z.object({
  productSlugs: z
    .array(z.string().trim().min(1).max(160))
    .min(1)
    .max(3)
    .describe('1 to 3 exact catalog product slugs to research'),
  topic: z
    .enum(ekaetteSpecTopics)
    .describe('The technical specification topic to verify'),
});
