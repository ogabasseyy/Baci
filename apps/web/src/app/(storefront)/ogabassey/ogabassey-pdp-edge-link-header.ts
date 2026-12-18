import { OGABASSEY_DOMAIN } from '@/config/ogabassey';

const OGABASSEY_PDP_STATIC_HEADER_PRODUCT_SLUG_PATTERN = /^[a-zA-Z0-9-]+$/;

/**
 * Returns true when `next.config.ts` emits `OGABASSEY_PDP_LINK_HEADER_VALUE`
 * (including `<https://cdn.ogabassey.com>; rel=preconnect`) for this route.
 *
 * `next.config.ts` restricts that HTTP `Link` header to `(www.)?ogabassey.com`
 * hosts and alphanumeric/hyphen `productSlug` segments, so other merchant hosts,
 * path-based tenants, and dotted slugs (e.g. `iphone-v1.2`) keep the runtime
 * React `preconnect()` fallback.
 */
export function hasStaticOgabasseyPdpCdnPreconnect({
  slug,
  productSlug,
}: {
  slug: string;
  productSlug?: string | null;
}): boolean {
  if (slug.trim().toLowerCase() !== OGABASSEY_DOMAIN.toLowerCase()) {
    return false;
  }

  return Boolean(
    productSlug &&
      OGABASSEY_PDP_STATIC_HEADER_PRODUCT_SLUG_PATTERN.test(productSlug)
  );
}
