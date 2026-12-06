import { OGABASSEY_STATIC_TENANTS } from '@/app/(storefront)/[slug]/ogabassey-static-params';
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
 * The monitored routes are always included even if the wider catalog read
 * fails. Unlisted categories still render on demand.
 */
export async function resolveCategoryStaticParams(): Promise<
  CategoryStaticParam[]
> {
  let categories: Awaited<ReturnType<typeof getCachedCategories>> = [];
  try {
    categories = await getCachedCategories(OGABASSEY_MERCHANT_ID);
  } catch {
    // The monitored routes still render when the wider catalog is unavailable.
  }

  const seen = new Set<string>();
  const params: CategoryStaticParam[] = [];

  for (const category of OGABASSEY_PRIORITY_PRERENDER_CATEGORIES) {
    seen.add(category);
    for (const slug of OGABASSEY_STATIC_TENANTS)
      params.push({ slug, category });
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

  return params;
}
