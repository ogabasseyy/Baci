import { normalizeOrigin } from '@/lib/normalize-origin';
import type { RawDbProduct } from '@/lib/raw-db-product';
import { getValidatedProductUrl } from '@/lib/seo-utils';

function resolvePrimaryCategory(
  rawProduct: RawDbProduct
): { name?: string; slug?: string } | null {
  const fromJoinTable = rawProduct.product_categories?.find(
    (entry) => entry?.categories
  )?.categories;
  const primary =
    fromJoinTable ??
    (Array.isArray(rawProduct.categories)
      ? (rawProduct.categories[0] ?? null)
      : (rawProduct.categories ?? null));
  if (!primary) {
    return null;
  }

  return {
    name: primary.name ?? undefined,
    slug: primary.slug ?? undefined,
  };
}

/**
 * Canonical HTML product URL for a raw catalog row, used as the
 * `rel="canonical"` target for explicit `.md` product mirrors. Mirrors the
 * HTML product route's `getValidatedProductUrl(product, baseUrl, merchantSlug)`
 * call and preserves an absent category so uncategorized products resolve to
 * `/products/{slug}` rather than inventing `general`.
 */
export function buildProductCanonicalUrl(
  baseUrl: string,
  rawProduct: RawDbProduct,
  merchantSlug?: string | null
): string {
  const canonicalUrl =
    typeof rawProduct.canonical_url === 'string'
      ? rawProduct.canonical_url
      : null;

  return getValidatedProductUrl(
    {
      id: rawProduct.id,
      name: rawProduct.name,
      slug: rawProduct.slug ?? undefined,
      category: rawProduct.category ?? null,
      category_slug: rawProduct.category_slug ?? undefined,
      canonical_url: canonicalUrl,
      categories: resolvePrimaryCategory(rawProduct),
    },
    normalizeOrigin(baseUrl),
    merchantSlug
  );
}
