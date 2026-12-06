import type { ChatAutoReplyProduct } from '@/ai/chat-auto-reply';
import { DEFAULT_ROOT_DOMAIN } from '@/lib/default-root-domain';
import { isPlatformHost, ROOT_DOMAIN } from '@/lib/proxy/host';
import { normalizeHttpsOrigin } from './commerce-context-bindings';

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
  if (!path || !storeSlug) return null;
  const [, routeSlug, domainRootPath] = STORE_ROUTE.exec(path) ?? [];
  if (!domainRootPath || routeSlug?.toLowerCase() !== storeSlug.toLowerCase())
    return null;
  const origin = normalizeHttpsOrigin(storefrontOrigin);
  if (!origin) {
    return { path, publicOptionsUrl: `${PLATFORM_ORIGIN}${path}` };
  }
  const optionsPath = isPlatformHost(new URL(origin).hostname)
    ? path
    : domainRootPath;
  return { path, publicOptionsUrl: `${origin}${optionsPath}` };
}
