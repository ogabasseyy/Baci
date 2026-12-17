import { isOgabasseyStaticTenant } from '@/app/(storefront)/[slug]/ogabassey-static-params';
import { shouldUseCommittedCategoryHero } from './should-use-committed-category-hero';

interface CategoryFilteredMarkerProps {
  params: Promise<{ slug: string; category: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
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
