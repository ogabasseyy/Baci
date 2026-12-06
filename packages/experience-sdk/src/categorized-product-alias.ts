import type { StorefrontRouteDeclaration } from './storefront-router';

const CATEGORIZED_PDP_RESERVED_FIRST = new Set(
  'about|account|api|auth|blog|cart|category|checkout|collections|compare|contact|delete-account|faq|feeds|gift-cards|imei-check|llms-full.txt|llms.txt|member-status|my-account|order-success|pages|privacy|privacy-policy|product|product-category|products|published|quiz|receipts|repair|repairs|returns|reviews|rewards|robots.txt|search|shipping|sitemap|storefront|swap|terms|terms-and-conditions|terms-of-service|track-order|wallet|warranty|wishlist|_baci'.split(
    '|'
  )
);

export function matchCategorizedStorefrontProductAlias(
  pathname: string,
  routes: readonly StorefrontRouteDeclaration[],
  productSlug?: string | null
): { view: 'product'; params: Record<string, string> } | null {
  if (
    typeof pathname !== 'string' ||
    !/^\/[a-z0-9-]+\/[a-z0-9-]+$/.test(pathname)
  ) {
    return null;
  }
  let paramName = '';
  for (const route of routes) {
    if (route.view !== 'product') continue;
    const match = /^\/products\/(?::([a-zA-Z0-9_]+)|\[([a-zA-Z0-9_]+)\])$/.exec(
      route.path
    );
    const candidate = match?.[1] ?? match?.[2] ?? '';
    if (
      candidate &&
      candidate !== 'id' &&
      candidate !== 'sku' &&
      candidate !== 'productId' &&
      candidate !== 'variant' &&
      candidate !== 'variantId'
    ) {
      if (paramName && paramName !== candidate) return null;
      paramName = candidate;
    }
  }
  if (!paramName) return null;
  const [, family = '', handle = ''] = pathname.split('/');
  if (
    !family ||
    !handle ||
    CATEGORIZED_PDP_RESERVED_FIRST.has(family) ||
    handle === 'compare'
  ) {
    return null;
  }
  if (productSlug !== undefined && productSlug !== handle) {
    return null;
  }
  return {
    view: 'product',
    params: { categorySlug: family, [paramName]: handle },
  };
}
