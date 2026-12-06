import type { ChatAutoReplyProduct } from '@/ai/chat-auto-reply';

const PRODUCT_ROUTE =
  /^\/(?:[a-z0-9_-]+\/){1,3}[a-z0-9_-]+(?:\?arm=(?:pilot|control))?$/i;
const STORE_ROUTE = /^\/[a-z0-9]+(?:-[a-z0-9]+)*\/[^/]+\//i;

/** Baci's public host accepts product routes prefixed with a verified store slug. */
export function resolveChatwootProductDestination({
  productPath: path,
  storeSlug,
}: Pick<ChatAutoReplyProduct, 'productPath' | 'storeSlug'>) {
  if (!path || !PRODUCT_ROUTE.test(path)) return null;
  const publicOptionsUrl =
    storeSlug &&
    path.toLowerCase().startsWith(`/${storeSlug.toLowerCase()}/`) &&
    STORE_ROUTE.test(path)
      ? `https://usebaci.com${path}`
      : null;
  return { path, publicOptionsUrl };
}
