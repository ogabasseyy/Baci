import {
  type StorefrontAgentUiEvent,
  type StorefrontAgentUiProduct,
  storefrontAgentUiContract,
} from '@baci/shared/contracts/storefront-agent-ui';
import { chatProductRouteIdSchema } from '@/schemas/chat-product-route-id';

const PRODUCT_ROUTE_SEGMENT =
  /^(?=[\p{L}\p{N}])(?=.*[\p{L}\p{N}]\p{M}*$)[\p{L}\p{N}\p{M}\p{Pd}\u2212_.]+$/u;

export function getChatDisplayProducts(
  events: StorefrontAgentUiEvent[],
  onInvalidRoute?: () => void
): Array<StorefrontAgentUiProduct & { slug: string }> {
  const ordered = new Map<
    string,
    StorefrontAgentUiProduct & { slug: string }
  >();
  for (const { products } of events) {
    for (const product of products) {
      const slug =
        product.slug ??
        (chatProductRouteIdSchema.safeParse(product.id).success
          ? product.id
          : null);
      // Expo encodes the route parameter. Keep the catalog spelling for lookup.
      if (
        slug &&
        slug.length <= storefrontAgentUiContract.maxProductSlugLength &&
        !slug.includes('..') &&
        PRODUCT_ROUTE_SEGMENT.test(slug)
      ) {
        // Map updates retain the first position while keeping the newest complete card.
        const imageUrl =
          product.imageUrl && /^https:\/\//i.test(product.imageUrl)
            ? product.imageUrl
            : null;
        // Legacy HTTP media is accepted on the wire. The native card displays a placeholder.
        ordered.set(product.id, { ...product, slug, imageUrl });
      } else {
        onInvalidRoute?.();
      }
    }
  }
  return [...ordered.values()];
}
