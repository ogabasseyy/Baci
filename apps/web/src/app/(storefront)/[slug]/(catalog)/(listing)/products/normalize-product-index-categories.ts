import type { getStorefrontCategories } from '@/lib/cached-data';
import { canonicalizeCategorySlug } from '@/lib/storefront-canonical-url';

export function normalizeProductIndexCategories(
  categories: Awaited<ReturnType<typeof getStorefrontCategories>>['categories']
) {
  return Array.from(
    new Map(
      categories
        .filter((category) => category.is_active !== false)
        .map((category) => {
          const canonicalSlug = canonicalizeCategorySlug(category.slug);
          if (canonicalSlug === null) {
            return null;
          }
          // Replace the raw slug with its canonical form so downstream link
          // rendering always targets the canonical category URL, even when the
          // retained duplicate happened to have odd casing or whitespace.
          return {
            ...category,
            slug: canonicalSlug,
            canonicalSlug,
          };
        })
        .filter(
          (category): category is NonNullable<typeof category> =>
            category !== null
        )
        // Key by the canonical (trimmed + lowercased) form of the merchant's
        // stored slug. This preserves distinct merchant-defined categories such
        // as `samsung` and `smartphones` so they each resolve to their own
        // category page, while still collapsing case/whitespace duplicates.
        .map((category) => [category.canonicalSlug, category])
    ).values()
  );
}
