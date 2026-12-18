import { hasStaticOgabasseyPdpCdnPreconnect } from '@/app/(storefront)/ogabassey/ogabassey-pdp-edge-link-header';
import { OgabasseyPdpProductResourceHints } from '@/app/(storefront)/ogabassey/ogabassey-pdp-product-resource-hints';
import { prefetchOgabasseyCdnDns } from '@/components/storefront/ogabassey/config/storefront-resource-hints';
import { OGABASSEY_DOMAIN } from '@/config/ogabassey';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import { isOgabasseyCdnImageUrl } from '@/lib/ogabassey-cdn-image-url';
import { getProductRouteControl } from './category-product-route-control';

export type ProductParams = Promise<{
  slug: string;
  category: string;
  productSlug: string;
}>;

export async function ResponsiveProductImageHint({
  params,
}: {
  params: ProductParams;
}) {
  const { slug, category, productSlug } = await params;
  if (slug.toLowerCase() !== OGABASSEY_DOMAIN.toLowerCase()) return null;

  // Start the image connection while the catalogue resolves its exact offer.
  prefetchOgabasseyCdnDns();

  const route = await getProductRouteControl(slug, category, productSlug);
  const result = route?.result;
  if (
    !result ||
    !('product' in result) ||
    result.categoryMismatch ||
    result.needsValuesRedirect ||
    !result.merchant.is_published ||
    result.merchant.template_id !== OGABASSEY_TEMPLATE_ID
  ) {
    return null;
  }

  const src = result.product.imageLarge || result.product.image;
  if (!src || !isOgabasseyCdnImageUrl(src)) return null;

  // The request-scoped page still owns the selected variant's high-priority
  // hint. The default guess can start before the query is available and yields
  // priority if the selected variant needs another image.
  const omitCdnPreconnect = hasStaticOgabasseyPdpCdnPreconnect({
    slug,
    productSlug,
  });

  return (
    <OgabasseyPdpProductResourceHints
      fetchPriority="low"
      src={src}
      productId={result.product.id}
      {...(omitCdnPreconnect ? { omitCdnPreconnect: true } : {})}
    />
  );
}
