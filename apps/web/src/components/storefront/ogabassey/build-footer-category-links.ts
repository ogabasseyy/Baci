import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { storefrontRouteSegments } from '@/config/storefront-route-segments';
import type { CategoryNavItem } from '@/lib/cached-categories';
import { normalizeStorefrontCategorySlug } from '@/lib/normalize-storefront-category-slug';

export type SemanticFooterLink = [label: string, path: string];

export const MAX_FOOTER_CATEGORY_LINKS = 10;
const MAX_CATEGORY_SLUG_LENGTH = 80;
const VALID_CATEGORY_SLUG_REGEX = /^[a-z0-9][a-z0-9-]*[a-z0-9]$|^[a-z0-9]$/;

/**
 * Static first-segment routes under `/(storefront)/[slug]/` (sourced from the
 * canonical `storefrontRouteSegments` sets plus metadata/platform routes) that
 * take App Router precedence over `/[category]` or duplicate utility/policy links.
 */
const RESERVED_STOREFRONT_CATEGORY_SLUGS = new Set<string>([
  ...storefrontRouteSegments.RETIRED_SLUG_STRIP_LIVE_PAGE_SEGMENTS,
  ...storefrontRouteSegments.CUSTOM_DOMAIN_APP_ROUTE_FIRST_SEGMENTS,
  'admin',
  'dashboard',
  'help',
  'login',
  'logout',
  'opengraph-image',
  'orders',
  'saved',
]);

export function buildFooterCategoryLinks(
  navigationCategories?: readonly CategoryNavItem[] | null,
  maxLinks: number = MAX_FOOTER_CATEGORY_LINKS,
  merchantId?: string
): SemanticFooterLink[] {
  if (
    !navigationCategories ||
    navigationCategories.length === 0 ||
    maxLinks <= 0
  ) {
    return [];
  }

  const deduped: SemanticFooterLink[] = [];
  const slotByPath = new Map<
    string,
    { index: number; isCanonicalSlug: boolean }
  >();

  for (const category of navigationCategories) {
    const label = category.name?.trim();
    const rawSlug = category.slug?.trim().toLowerCase();
    if (!label || !rawSlug) {
      continue;
    }

    const normalizedSlug =
      merchantId === OGABASSEY_MERCHANT_ID
        ? normalizeStorefrontCategorySlug(rawSlug)
        : rawSlug;
    if (
      !normalizedSlug ||
      normalizedSlug.length > MAX_CATEGORY_SLUG_LENGTH ||
      !VALID_CATEGORY_SLUG_REGEX.test(normalizedSlug) ||
      RESERVED_STOREFRONT_CATEGORY_SLUGS.has(normalizedSlug)
    ) {
      continue;
    }

    const path = `/${normalizedSlug}`;
    const isCanonicalSlug = rawSlug === normalizedSlug;
    const existing = slotByPath.get(path);

    if (existing) {
      if (!existing.isCanonicalSlug && isCanonicalSlug) {
        deduped[existing.index] = [label, path];
        slotByPath.set(path, {
          index: existing.index,
          isCanonicalSlug: true,
        });
      }
      continue;
    }

    const index = deduped.length;
    deduped.push([label, path]);
    slotByPath.set(path, { index, isCanonicalSlug });
  }

  return deduped.slice(0, maxLinks);
}
