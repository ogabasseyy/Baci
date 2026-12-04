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
      // Keep the catalog's exact casing and dotted slugs for native slug lookup.
      if (
        slug &&
        slug.length <= 200 &&
        !slug.includes('..') &&
        /^(?=[a-z0-9])(?=.*[a-z0-9]$)[a-z0-9_.]+(?:-[a-z0-9_.]+)*$/i.test(slug)
      ) {
        // Keep the original route within a reply while accepting fresher inventory.
        ordered.set(
          product.id,
          existing && existing.slug !== slug
            ? {
                ...existing,
                price: product.price,
                stock: product.stock,
                manageStock: product.manageStock,
              }
            : { ...product, slug }
        );
      }
    }
  }
  return [...ordered.values()];
}
