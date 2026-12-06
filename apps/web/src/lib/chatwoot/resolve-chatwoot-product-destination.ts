import type { ChatAutoReplyProduct } from '@/ai/chat-auto-reply';
import { DEFAULT_ROOT_DOMAIN } from '@/lib/default-root-domain';
import { ROOT_DOMAIN } from '@/lib/proxy/host';
import { isStorefrontProductSlugSegment } from '@/lib/serialize-storefront-product-path-segment';
import { isValidMerchantSlug } from '@/lib/validation';
import { normalizeHttpsOrigin } from './commerce-context-bindings';

const STORE_ROUTE = /^\/([^/]+)\/([^/]+)\/([^/]+)$/;
const PLATFORM_ORIGIN =
  normalizeHttpsOrigin(`https://${ROOT_DOMAIN}`) ??
  `https://${DEFAULT_ROOT_DOMAIN}`;

function canonicalProductSegment(segment: string) {
  try {
    const decoded = decodeURIComponent(segment);
    return isStorefrontProductSlugSegment(decoded)
      ? encodeURIComponent(decoded)
      : null;
  } catch {
    return null;
  }
}

/** Route a store-scoped PDP through the canonical public platform. */
export function resolveChatwootProductDestination({
  productPath: path,
  storeSlug,
}: Pick<ChatAutoReplyProduct, 'productPath' | 'storeSlug'>) {
  if (!path || !storeSlug) return null;
  const separator = path.indexOf('?');
  const pathname = separator === -1 ? path : path.slice(0, separator);
  const query = separator === -1 ? '' : path.slice(separator);
  const [, routeSlug, category, productSlug] = STORE_ROUTE.exec(pathname) ?? [];
  const canonicalSlug = storeSlug.toLowerCase();
  if (
    !isValidMerchantSlug(canonicalSlug) ||
    routeSlug?.toLowerCase() !== canonicalSlug
  )
    return null;
  const canonicalCategory = canonicalProductSegment(category);
  const canonicalProduct = canonicalProductSegment(productSlug);
  if (!canonicalCategory || !canonicalProduct) return null;
  // Cards identify the product. The storefront picker resolves options and live stock.
  const labPin = /^\?arm=(?:pilot|control)$/i.test(query) ? query : '';
  const canonicalPath = `/${canonicalSlug}/${canonicalCategory}/${canonicalProduct}${labPin}`;
  return {
    path: canonicalPath,
    publicOptionsUrl: `${PLATFORM_ORIGIN}${canonicalPath}`,
  };
}
