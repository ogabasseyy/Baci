import type { ChatAutoReplyProduct } from '@/ai/chat-auto-reply';
import { DEFAULT_ROOT_DOMAIN } from '@/lib/default-root-domain';
import { ROOT_DOMAIN } from '@/lib/proxy/host';
import { normalizeHttpsOrigin } from './commerce-context-bindings';

const STORE_ROUTE = /^\/([a-z0-9]+(?:-[a-z0-9]+)*)\/[a-z0-9_-]+\/[a-z0-9_-]+$/i;
const PLATFORM_ORIGIN =
  normalizeHttpsOrigin(`https://${ROOT_DOMAIN}`) ??
  `https://${DEFAULT_ROOT_DOMAIN}`;

/** Route a store-scoped PDP through the canonical public platform. */
export function resolveChatwootProductDestination({
  productPath: path,
  storeSlug,
}: Pick<ChatAutoReplyProduct, 'productPath' | 'storeSlug'>) {
  if (!path || !storeSlug) return null;
  const separator = path.indexOf('?');
  const pathname = separator === -1 ? path : path.slice(0, separator);
  const query = separator === -1 ? '' : path.slice(separator);
  const [, routeSlug] = STORE_ROUTE.exec(pathname) ?? [];
  const canonicalSlug = storeSlug.toLowerCase();
  if (!routeSlug || routeSlug.toLowerCase() !== canonicalSlug) return null;
  const labPin = /^\?arm=(?:pilot|control)$/i.test(query) ? query : '';
  const canonicalPath = `/${canonicalSlug}${pathname.slice(routeSlug.length + 1)}${labPin}`;
  return {
    path: canonicalPath,
    publicOptionsUrl: `${PLATFORM_ORIGIN}${canonicalPath}`,
  };
}
