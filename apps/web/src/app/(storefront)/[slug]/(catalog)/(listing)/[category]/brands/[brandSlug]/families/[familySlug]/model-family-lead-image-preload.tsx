import { unstable_rethrow } from 'next/navigation';
import { isOgabasseyStaticTenant } from '@/app/(storefront)/[slug]/ogabassey-static-params';
import { modelFamilyAuthorityPageLoader } from '@/lib/storefront-category/load-model-family-authority-page';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import { evaluateStorefrontSlugSafety } from '@/lib/storefront-slug-safety';
import { emitProductIndexLeadImagePreload } from '../../../../../emit-listing-lead-image-preload';

/**
 * Emits the model family authority hub's first product card `<link rel="preload">`
 * in `<head>` outside `<Suspense>` for static OgaBassey tenants.
 */
export async function ModelFamilyLeadImagePreload({
  params,
}: {
  params: Promise<{
    slug: string;
    category: string;
    brandSlug: string;
    familySlug: string;
  }>;
}) {
  const { slug, category, brandSlug, familySlug } = await params;

  if (
    !isOgabasseyStaticTenant(slug) ||
    !evaluateStorefrontSlugSafety(slug).safe ||
    !evaluateStorefrontSlugSafety(category).safe ||
    !evaluateStorefrontSlugSafety(brandSlug).safe ||
    !evaluateStorefrontSlugSafety(familySlug).safe
  ) {
    return null;
  }

  try {
    const page = await modelFamilyAuthorityPageLoader.load({
      merchantSlug: slug,
      categorySlug: category,
      brandSlug,
      familySlug,
    });

    if (
      !page ||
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
