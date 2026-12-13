import { normalizeOrigin } from '@/lib/normalize-origin';
import type { RawDbProduct } from '@/lib/raw-db-product';
import { buildAgentProductUrl } from '@/lib/storefront-agent-urls';

function resolvePrimaryCategory(
  rawProduct: RawDbProduct
): { name?: string | null; slug?: string | null } | null {
  const fromJoinTable = rawProduct.product_categories?.find(
    (entry) => entry?.categories
  )?.categories;
  if (fromJoinTable) {
    return fromJoinTable;
  }

  if (Array.isArray(rawProduct.categories)) {
    return rawProduct.categories[0] ?? null;
  }

  return rawProduct.categories ?? null;
}

/**
 * Canonical HTML product URL for a raw catalog row, used as the
 * `rel="canonical"` target for explicit `.md` product mirrors. Preserves an
 * absent category so uncategorized products resolve to `/products/{slug}` just
 * like the HTML product route, rather than inventing `general`.
 */
export function buildProductCanonicalUrl(
  origin: string,
  rawProduct: RawDbProduct
): string {
  const canonicalUrl =
    typeof rawProduct.canonical_url === 'string'
      ? rawProduct.canonical_url
      : null;

  return buildAgentProductUrl({
    baseUrl: normalizeOrigin(origin),
    product: {
      id: rawProduct.id,
      name: rawProduct.name,
      slug: rawProduct.slug ?? null,
      category: rawProduct.category ?? null,
      category_slug: rawProduct.category_slug ?? null,
      canonical_url: canonicalUrl,
      categories: resolvePrimaryCategory(rawProduct),
    },
  });
}
