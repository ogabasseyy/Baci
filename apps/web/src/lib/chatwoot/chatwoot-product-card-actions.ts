import type { ChatAutoReplyProduct } from '@/ai/chat-auto-reply';

const PRODUCT_ROUTE =
  /^\/(?:[a-z0-9_-]+\/){1,3}[a-z0-9_-]+(?:\?arm=(?:pilot|control))?$/i;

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
  return path && storefrontOrigin
    ? [
        ...details,
        { type: 'link', text: 'Options', uri: `${storefrontOrigin}${path}` },
      ]
    : details;
}
