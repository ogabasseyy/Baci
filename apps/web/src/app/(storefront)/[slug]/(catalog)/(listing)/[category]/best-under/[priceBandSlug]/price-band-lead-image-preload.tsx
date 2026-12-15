import { unstable_rethrow } from 'next/navigation';
import { isOgabasseyStaticTenant } from '@/app/(storefront)/[slug]/ogabassey-static-params';
import { loadPriceBandPage } from '@/lib/storefront-compare/load-price-band-page';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import { evaluateStorefrontSlugSafety } from '@/lib/storefront-slug-safety';
import { emitProductIndexLeadImagePreload } from '../../../emit-listing-lead-image-preload';

/**
 * Emits the price-band hub's first product card `<link rel="preload">` in
 * `<head>` outside `<Suspense>` for static OgaBassey tenants.
 */
export async function PriceBandLeadImagePreload({
  params,
}: {
  params: Promise<{
    slug: string;
    category: string;
    priceBandSlug: string;
  }>;
}) {
  const { slug, category, priceBandSlug } = await params;

  if (
    !isOgabasseyStaticTenant(slug) ||
    !evaluateStorefrontSlugSafety(slug).safe ||
    !evaluateStorefrontSlugSafety(category).safe ||
    !evaluateStorefrontSlugSafety(priceBandSlug).safe
  ) {
    return null;
  }

  try {
    const page = await loadPriceBandPage(
      {
        merchantSlug: slug,
        categorySlug: category,
        priceBandSlug,
      },
      { includeRequestPathPrefix: false }
    );

    if (
      !page?.isIndexable ||
      isStorefrontUnpublished(page.merchant) ||
      page.merchant.slug !== 'ogabassey'
    ) {
      return null;
    }

    emitProductIndexLeadImagePreload(page.products[0]?.image);
  } catch (error) {
    unstable_rethrow(error);
  }

  return null;
}
