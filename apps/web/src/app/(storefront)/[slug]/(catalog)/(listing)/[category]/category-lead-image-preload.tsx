import { unstable_rethrow } from 'next/navigation';
import { isOgabasseyStaticTenant } from '@/app/(storefront)/[slug]/ogabassey-static-params';
import {
  getCachedCategoryPageData,
  getCachedMerchant,
  getCachedMerchantByDomain,
} from '@/lib/cached-data';
import { STOREFRONT_PRODUCTS_PER_PAGE } from '@/lib/storefront-pagination';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import { evaluateStorefrontSlugSafety } from '@/lib/storefront-slug-safety';
import { isDomainIdentifier } from '@/lib/validation';
import { emitListingLeadImagePreload } from '../emit-listing-lead-image-preload';
import { isCategoryUnavailable } from './category-page-missing-state';
import { resolveCategoryLeadPreloadTarget } from './resolve-category-lead-preload-target';
import type { CategoryPageMetadataProps } from './resolve-category-page-metadata';

/**
 * Emits the category LCP image `<link rel="preload">` inside the static `<head>`
 * shell outside `<Suspense>` so Chrome starts fetching the lead hero/card image
 * immediately instead of waiting for streamed RSC HTML.
 *
 * Awaits `params` only (never `searchParams`, `headers()`, `cookies()`, or `connection()`),
 * and never calls `notFound()`.
 */
export async function CategoryLeadImagePreload({
  params,
}: Pick<CategoryPageMetadataProps, 'params'>) {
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

    if (isCategoryUnavailable(data)) {
      return null;
    }

    emitListingLeadImagePreload(
      resolveCategoryLeadPreloadTarget({
        categorySlug: category,
        country: merchant.country,
        data,
        prioritizeFirstRowImages: true,
      })
    );
  } catch (error) {
    unstable_rethrow(error);
  }

  return null;
}
