import type { ChatAutoReplyProduct } from '@/ai/chat-auto-reply';

import { resolveChatwootProductDestination } from './resolve-chatwoot-product-destination';

export function buildChatwootProductCardActions(
  card: ChatAutoReplyProduct,
  storefrontOrigin: string | null
) {
  const product = resolveChatwootProductDestination(card);
  const path = product?.path;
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
      : product?.publicOptionsUrl;
  return destination
    ? [...details, { type: 'link', text: 'Options', uri: destination }]
    : details;
}
