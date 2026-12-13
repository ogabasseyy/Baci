import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { isOgabasseyStaticTenant } from '@/app/(storefront)/[slug]/ogabassey-static-params';
import { CatalogListingLoading } from '@/app/(storefront)/[slug]/storefront-loading-ui';
import { StorefrontRouteAppearance } from '@/app/(storefront)/storefront-route-appearance';
import { isPaginatedCategory } from '@/config/ogabassey-category-pagination';
import { parseStorefrontPageParam } from '@/lib/storefront-pagination';
import { CategoryPageContent } from '../../category-page-content';
import {
  type CategoryPageMetadataProps,
  resolveCategoryPageMetadata,
} from '../../resolve-category-page-metadata';

async function checkListing(props: CategoryPageMetadataProps) {
  const [{ slug, category }, query] = await Promise.all([
    props.params,
    props.searchParams,
  ]);
  const page = parseStorefrontPageParam(query.page);
  if (
    !isOgabasseyStaticTenant(slug) ||
    !isPaginatedCategory(category) ||
    !page ||
    page < 2 ||
    !Number.isSafeInteger(page)
  )
    notFound();
  return slug;
}

export async function generateMetadata(props: CategoryPageMetadataProps) {
  await checkListing(props);
  return resolveCategoryPageMetadata({ ...props, paginatedRoute: true });
}

async function PaginatedListing(props: CategoryPageMetadataProps) {
  const slug = await checkListing(props);
  return (
    <StorefrontRouteAppearance identifier={slug}>
      <CategoryPageContent
        params={props.params}
        searchParams={props.searchParams}
      />
    </StorefrontRouteAppearance>
  );
}

export default function CategoryPaginationPage(
  props: CategoryPageMetadataProps
) {
  return (
    <Suspense fallback={<CatalogListingLoading />}>
      <PaginatedListing {...props} />
    </Suspense>
  );
}
