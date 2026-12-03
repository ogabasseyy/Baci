import type {
  StorefrontAgentUiEvent,
  StorefrontAgentUiProduct,
} from '@baci/shared/contracts/storefront-agent-ui';

export function getChatDisplayProducts(
  events: StorefrontAgentUiEvent[]
): Array<StorefrontAgentUiProduct & { slug: string }> {
  const ordered = new Map<
    string,
    StorefrontAgentUiProduct & { slug: string }
  >();
  for (const { products } of events) {
    for (const product of products) {
      const slug = product.slug;
      if (slug && /^[a-z0-9][a-z0-9_-]{0,254}$/i.test(slug)) {
        ordered.set(product.id, { ...product, slug });
      }
    }
  }
  return [...ordered.values()];
}
