import { unstable_rethrow } from 'next/navigation';
import { isOgabasseyStaticTenant } from '@/app/(storefront)/[slug]/ogabassey-static-params';
import { getRequestScopedMerchant } from '@/lib/cached-data';
import { getCachedStorefrontProductIndex } from '@/lib/cached-storefront-product-index';
import { STOREFRONT_PRODUCTS_PER_PAGE } from '@/lib/storefront-pagination';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import { isValidMerchantIdentifier } from '@/lib/validation';
import { emitProductIndexLeadImagePreload } from '../emit-listing-lead-image-preload';

/**
 * Emits the `/products` page-1 LCP image `<link rel="preload">` inside the
 * static `<head>` shell outside `<Suspense>` so Chrome fetches card 0 immediately.
 *
 * Awaits `params` only (never `searchParams`, `headers()`, `cookies()`, or `connection()`),
 * and never calls `notFound()`.
 */
export async function ProductsLeadImagePreload({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;

  if (!isOgabasseyStaticTenant(slug) || !isValidMerchantIdentifier(slug)) {
    return null;
  }

  try {
    const merchant = await getRequestScopedMerchant(slug);
    if (
      !merchant ||
      isStorefrontUnpublished(merchant) ||
      merchant.slug !== 'ogabassey'
    ) {
      return null;
    }

    const productIndex = await getCachedStorefrontProductIndex(merchant.id, {
      page: 1,
      limit: STOREFRONT_PRODUCTS_PER_PAGE,
    });
    if (!productIndex.hasError) {
      emitProductIndexLeadImagePreload(productIndex.products[0]?.image);
    }
  } catch (error) {
    unstable_rethrow(error);
  }

  return null;
}
