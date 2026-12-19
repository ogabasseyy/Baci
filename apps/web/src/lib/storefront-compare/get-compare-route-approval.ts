import { cacheLife } from 'next/cache';
import { getPublishedCompareRouteIndex } from './get-cached-maintained-compare-route-manifest';
import { hasMaintainedProductCompareRoute } from './has-maintained-product-compare-route';

// Only a durable revision can reject a pair before loading category inventory.
// A brand route can continue to the brand resolver without approving products.
export async function getCompareRouteApproval(
  input: Parameters<typeof hasMaintainedProductCompareRoute>[0]
) {
  const published = await getPublishedCompareRouteIndex({
    merchantId: input.merchantId,
    categorySlug: input.categorySlug,
    storeSlug: input.merchantSlug,
    storeUrl: input.storeUrl,
  });
  const approved = published?.productRoutes.includes(input.comparisonSlug);
  if (published && !approved && published.brandSlug !== input.comparisonSlug) {
    // Limit cache retention for arbitrary crawler-generated keys.
    cacheLife({ stale: 30, revalidate: 60, expire: 300 });
    return null;
  }

  let maintainedRoutes = published?.productRoutes;
  return {
    get maintainedRoutes() {
      return maintainedRoutes ?? [];
    },
    async isProductApproved() {
      return (
        approved ??
        (await hasMaintainedProductCompareRoute(input, (routes) => {
          maintainedRoutes = routes;
        }))
      );
    },
  };
}
