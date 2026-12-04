import {
  type StorefrontAgentUiEvent,
  type StorefrontAgentUiProduct,
  storefrontAgentUiContract,
} from '@baci/shared/contracts/storefront-agent-ui';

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
      const slug = product.slug;
      // Keep the catalog's exact casing and dotted slugs for native slug lookup.
      if (
        slug &&
        slug.length <= storefrontAgentUiContract.maxProductSlugLength &&
        !slug.includes('..') &&
        /^(?=[a-z0-9])(?=.*[a-z0-9]$)[a-z0-9_.]+(?:-[a-z0-9_.]+)*$/i.test(slug)
      ) {
        // Map updates retain the first position while keeping the newest complete card.
        ordered.set(product.id, { ...product, slug });
      } else {
        onInvalidRoute?.();
      }
    }
  }
  return [...ordered.values()];
}
