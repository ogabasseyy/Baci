import type { ChatAutoReplyProduct } from '@/ai/chat-auto-reply';

const PRODUCT_ROUTE =
  /^\/(?:[a-z0-9_-]+\/){1,3}[a-z0-9_-]+(?:\?arm=(?:pilot|control))?$/i;
const STOREFRONT_ROUTE = /^\/[a-z0-9]+(?:-[a-z0-9]+)*\/[^/]+\//i;

/** Server-produced card paths carry the store slug on Baci's public host. */
export function getPublicProductOptionsUrl({
  productPath: path,
  storeSlug,
}: ChatAutoReplyProduct) {
  return path &&
    storeSlug &&
    path.toLowerCase().startsWith(`/${storeSlug.toLowerCase()}/`) &&
    PRODUCT_ROUTE.test(path) &&
    STOREFRONT_ROUTE.test(path)
    ? `https://usebaci.com${path}`
    : null;
}

export function buildChatwootProductCardActions(
  card: ChatAutoReplyProduct,
  storefrontOrigin: string | null
) {
  const path =
    card.productPath && PRODUCT_ROUTE.test(card.productPath)
      ? card.productPath
      : null;
  // The marked link formats the card's display fields. Chatwoot hides that
  // action, so storefront-only cards need a standard HTTPS link as well.
  const details = path
    ? [
        {
          type: 'link',
          text: 'View product',
          uri: path,
          payload: 'baci-storefront-product',
        },
      ]
    : [];
  if (!card.storefrontOnly) {
    return [
      ...details,
      { type: 'postback', text: 'Options', payload: `product:${card.slug}` },
    ];
  }
  const destination =
    path && storefrontOrigin
      ? `${storefrontOrigin}${path}`
      : getPublicProductOptionsUrl(card);
  return destination
    ? [...details, { type: 'link', text: 'Options', uri: destination }]
    : details;
}
