import { z } from 'zod';

const safeIdentifierSchema = z.string().trim().min(1).max(255);
const safeSlugSchema = z.string().trim().min(1).max(255);

const merchantRevalidateBlogBodySchema = z.strictObject({
  identifiers: z.array(safeIdentifierSchema).min(1).max(20),
  merchantId: z.string().trim().uuid().optional(),
  canonicalMerchantSlug: safeIdentifierSchema.optional(),
  listingCategories: z.array(safeSlugSchema).max(50).optional(),
  listingPages: z.array(z.number().int().positive()).max(50).optional(),
  postSlugs: z.array(safeSlugSchema).min(1).max(250),
});

const platformRevalidateBlogBodySchema = z.strictObject({
  scope: z.literal('platform'),
  postSlugs: z.array(safeSlugSchema).min(1).max(250).optional(),
});

/**
 * Body for `POST /api/internal/revalidate-blog`.
 *
 * Standalone VPS content jobs mutate blog rows outside a Next request context,
 * so they cannot call `revalidatePath`/`revalidateTag` directly. This payload
 * evicts either storefront merchant blog caches or platform blog + sitemap
 * caches (`scope: 'platform'`).
 */
export const internalRevalidateBlogBodySchema = z.union([
  merchantRevalidateBlogBodySchema,
  platformRevalidateBlogBodySchema,
]);
