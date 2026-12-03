import { PRERENDER_PLACEHOLDER_STORE_SLUG } from '@/app/(storefront)/[slug]/(catalog)/(pdp)/[category]/[productSlug]/product-static-params';
import { OGABASSEY_DOMAIN, OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { getCachedCategories } from '@/lib/cached-data';
import { evaluateStorefrontSlugSafety } from '@/lib/storefront-slug-safety';

export interface CategoryStaticParam {
  slug: string;
  category: string;
}

// Keep the actively monitored, high-traffic category hubs pinned first so they
// survive even a partially-empty catalog response.
const OGABASSEY_PRIORITY_PRERENDER_CATEGORIES = [
  'smartphones',
  'laptops',
  'gaming-laptops',
] as const;

/**
 * Prerenders OgaBassey's active category pages at build so each gets a PPR
 * static shell with its resolved `<title>`, `<meta name="description">`, and
 * canonical link baked into `<head>`. Without `generateStaticParams()`,
 * Next.js 16 Cache Components treats `[category]` as a dynamic segment and
 * streams `generateMetadata` into `<body>` (see `product-static-params.ts` and
 * `brand-authority-static-params.ts`).
 *
 * `cacheComponents` requires at least one param, so a failed category lookup
 * falls back to a placeholder that renders notFound; unlisted categories still
 * render on demand.
 */
export async function resolveCategoryStaticParams(): Promise<
  CategoryStaticParam[]
> {
  const placeholder: CategoryStaticParam[] = [
    {
      slug: PRERENDER_PLACEHOLDER_STORE_SLUG,
      category: 'smartphones',
    },
  ];

  let categories: Awaited<ReturnType<typeof getCachedCategories>> = [];
  try {
    categories = await getCachedCategories(OGABASSEY_MERCHANT_ID);
  } catch {
    return placeholder;
  }

  const seen = new Set<string>();
  const params: CategoryStaticParam[] = [];

  for (const category of OGABASSEY_PRIORITY_PRERENDER_CATEGORIES) {
    seen.add(category);
    params.push({ slug: OGABASSEY_DOMAIN, category });
  }

  for (const category of categories) {
    if (category.is_active === false) {
      continue;
    }
    const categorySlug = category.slug?.trim();
    if (!categorySlug || !evaluateStorefrontSlugSafety(categorySlug).safe) {
      continue;
    }
    if (seen.has(categorySlug)) {
      continue;
    }
    seen.add(categorySlug);
    params.push({ slug: OGABASSEY_DOMAIN, category: categorySlug });
  }

  return params.length > 0 ? params : placeholder;
}
