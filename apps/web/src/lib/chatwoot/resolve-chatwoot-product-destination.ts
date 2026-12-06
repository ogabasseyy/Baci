import type { ChatAutoReplyProduct } from '@/ai/chat-auto-reply';
import { DEFAULT_ROOT_DOMAIN } from '@/lib/default-root-domain';
import { isPlatformHost, ROOT_DOMAIN } from '@/lib/proxy/host';
import { normalizeHttpsOrigin } from './commerce-context-bindings';

const PRODUCT_ROUTE =
  /^\/(?:[a-z0-9_-]+\/){1,3}[a-z0-9_-]+(?:\?arm=(?:pilot|control))?$/i;
const STORE_ROUTE =
  /^\/([a-z0-9]+(?:-[a-z0-9]+)*)(\/[a-z0-9_-]+\/[a-z0-9_-]+(?:\?arm=(?:pilot|control))?)$/i;
const PLATFORM_ORIGIN =
  normalizeHttpsOrigin(`https://${ROOT_DOMAIN}`) ??
  `https://${DEFAULT_ROOT_DOMAIN}`;

/** Resolve a three-segment merchant PDP into the correct host routing mode. */
export function resolveChatwootProductDestination(
  {
    productPath: path,
    storeSlug,
  }: Pick<ChatAutoReplyProduct, 'productPath' | 'storeSlug'>,
  storefrontOrigin: string | null = null
) {
  if (!path || !PRODUCT_ROUTE.test(path)) return null;
  const [, routeSlug, domainRootPath] = STORE_ROUTE.exec(path) ?? [];
  if (
    !domainRootPath ||
    !storeSlug ||
    routeSlug?.toLowerCase() !== storeSlug.toLowerCase()
  ) {
    return { path, publicOptionsUrl: null };
  }
  const origin = storefrontOrigin ? URL.parse(storefrontOrigin) : null;
  if (origin?.protocol !== 'https:') {
    return { path, publicOptionsUrl: `${PLATFORM_ORIGIN}${path}` };
  }
  const optionsPath = isPlatformHost(origin.hostname) ? path : domainRootPath;
  return { path, publicOptionsUrl: `${origin.origin}${optionsPath}` };
}
