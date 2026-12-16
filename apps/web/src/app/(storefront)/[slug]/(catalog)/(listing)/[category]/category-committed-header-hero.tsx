import { unstable_rethrow } from 'next/navigation';
import { isOgabasseyStaticTenant } from '@/app/(storefront)/[slug]/ogabassey-static-params';
import { StorefrontRouteAppearance } from '@/app/(storefront)/storefront-route-appearance';
import { CategoryRecentCarousel } from '@/components/storefront/ogabassey/components/CategoryRecentCarousel';
import { buildCategoryDisplayTitle } from '@/components/storefront/ogabassey/pages/category-display-title';
import styles from '@/components/storefront/ogabassey/pages/category-page.module.css';
import { CategoryPageHeaderHero } from '@/components/storefront/ogabassey/pages/category-page-header-hero';
import { resolveCategoryLeadMediaState } from '@/components/storefront/ogabassey/pages/resolve-category-lead-media-state';
import {
  getCachedCategoryPageData,
  getCachedMerchant,
  getCachedMerchantByDomain,
} from '@/lib/cached-data';
import { STOREFRONT_PRODUCTS_PER_PAGE } from '@/lib/storefront-pagination';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import { evaluateStorefrontSlugSafety } from '@/lib/storefront-slug-safety';
import { isDomainIdentifier } from '@/lib/validation';
import {
  getCategoryPageProductSlots,
  toClientCategoryPageProducts,
} from './category-page-content-helpers';
import { isCategoryUnavailable } from './category-page-missing-state';
import { resolveCategoryPageProductGroups } from './category-page-product-groups';
import { shouldUseCommittedCategoryHero } from './should-use-committed-category-hero';

const CATEGORY_COMMITTED_HERO_HIDE_CSS =
  'body:has([data-category-listing-filtered]) [data-category-committed-hero]{display:none}';

interface CategoryCommittedHeroProps {
  params: Promise<{ slug: string; category: string }>;
  titleHeading?: 'h1' | 'h2';
}

interface CategoryFilteredMarkerProps {
  params: Promise<{ slug: string; category: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * Committed (non-fallback) category header + lead carousel hero for static
 * Ogabassey category pages. Must stay outside `<Suspense>` and await `params`
 * only (never `searchParams`, `headers()`, `cookies()`, or `connection()`).
 */
export async function CategoryCommittedHeaderHero({
  params,
  titleHeading = 'h1',
}: CategoryCommittedHeroProps) {
  if (titleHeading === 'h2') {
    return null;
  }

  const { slug, category } = await params;
  if (
    !isOgabasseyStaticTenant(slug) ||
    !evaluateStorefrontSlugSafety(slug).safe ||
    !evaluateStorefrontSlugSafety(category).safe
  ) {
    return null;
  }

  try {
    const merchant = isDomainIdentifier(slug)
      ? await getCachedMerchantByDomain(slug)
      : await getCachedMerchant(slug);

    if (
      !merchant ||
      isStorefrontUnpublished(merchant) ||
      merchant.slug !== 'ogabassey'
    ) {
      return null;
    }

    const data = await getCachedCategoryPageData(
      merchant.id,
      category,
      slug,
      0,
      STOREFRONT_PRODUCTS_PER_PAGE
    );

    if (isCategoryUnavailable(data) || data.isCollection) {
      return null;
    }

    const productSlots = getCategoryPageProductSlots(data);
    const { categoryPageProducts, productsArePrePaginated } =
      resolveCategoryPageProductGroups({
        category,
        country: merchant.country,
        data,
        hubProducts: [],
        pageStartIndex: 0,
        perPage: STOREFRONT_PRODUCTS_PER_PAGE,
        productSlots,
      });
    const clientProducts = toClientCategoryPageProducts(categoryPageProducts);
    const displayTitle = buildCategoryDisplayTitle(category);
    const categoryImage = !data.isCollection
      ? data.category?.image_url
      : undefined;
    const { showFeaturedCarousel } = resolveCategoryLeadMediaState({
      categorySlug: category,
      products: clientProducts,
      categoryImage,
      productsArePrePaginated: Boolean(productsArePrePaginated),
      currentPage: 1,
      currentPageNumber: 1,
      prioritizeFirstRowImages: true,
      viewMode: 'grid',
    });
    const basePath = isDomainIdentifier(slug) ? '' : `/${merchant.slug}`;

    return (
      <StorefrontRouteAppearance identifier={slug}>
        <div
          className={`${styles.page} flow-root pt-4`}
          data-category-committed-hero=""
        >
          <style href="storefront-category-committed-hero" precedence="high">
            {CATEGORY_COMMITTED_HERO_HIDE_CSS}
          </style>
          <CategoryPageHeaderHero
            basePath={basePath}
            displayTitle={displayTitle}
            featured={
              showFeaturedCarousel ? (
                <CategoryRecentCarousel
                  basePath={basePath}
                  categoryImage={categoryImage}
                  categoryName={displayTitle}
                  disableAdWhenSelectorPresent="[data-category-listing-filtered]"
                  key={category}
                  preloadLeadImage={false}
                  prioritizeLeadImage
                  products={clientProducts}
                />
              ) : null
            }
          />
        </div>
      </StorefrontRouteAppearance>
    );
  } catch (error) {
    unstable_rethrow(error);
    return null;
  }
}

/**
 * Streams a lightweight marker as soon as `searchParams` resolve when a
 * static Ogabassey request is paginated or graphics-filtered, hiding the
 * uncommitted page-1 hero before the full listing stream completes.
 */
export async function CategoryListingFilteredMarker({
  params,
  searchParams,
}: CategoryFilteredMarkerProps) {
  const [{ slug }, resolvedSearchParams] = await Promise.all([
    params,
    searchParams,
  ]);

  if (
    isOgabasseyStaticTenant(slug) &&
    !shouldUseCommittedCategoryHero({
      slug,
      pageParam: resolvedSearchParams.page,
      graphicsParam: resolvedSearchParams.graphics,
      emitStaticQuerySeoTags: true,
    })
  ) {
    return <div data-category-listing-filtered="" hidden />;
  }

  return null;
}

/**
 * Compact status line shown under the committed category hero while the
 * interactive toolbar, product grid, and hub sections stream in.
 */
export function CategoryListingStreamFallback() {
  return (
    <div
      role="status"
      aria-label="Loading product listing"
      aria-live="polite"
      className={`${styles.page} px-4 py-8 text-sm text-store-background-text md:px-6`}
    >
      Loading product listing
    </div>
  );
}
