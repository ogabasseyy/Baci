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
      const existing = ordered.get(product.id);
      if (existing && existing.slug !== slug) continue;
      // Keep the catalog's exact casing and dotted slugs for native slug lookup.
      if (
        slug &&
        slug.length <= 200 &&
        !slug.includes('..') &&
        /^(?=[a-z0-9])(?=.*[a-z0-9]$)[a-z0-9_.]+(?:-[a-z0-9_.]+)*$/i.test(slug)
      ) {
        ordered.set(product.id, { ...product, slug });
      }
    }
  }
  return [...ordered.values()];
}
