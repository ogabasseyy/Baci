import { normalizeOrigin } from '@/lib/normalize-origin';
import { normalizeProduct, type RawDbProduct } from '@/lib/normalize-product';
import { buildAgentProductUrl } from '@/lib/storefront-agent-urls';

/**
 * Canonical HTML product URL for a raw catalog row. Matches the
 * `Canonical product URL` line in product markdown and is used as the
 * `rel="canonical"` target for explicit `.md` product mirrors.
 */
export function buildProductCanonicalUrl(
  origin: string,
  rawProduct: RawDbProduct
): string {
  return buildAgentProductUrl({
    baseUrl: normalizeOrigin(origin),
    product: normalizeProduct(rawProduct),
  });
}
