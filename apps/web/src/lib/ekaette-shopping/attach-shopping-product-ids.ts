import type { FastCatalogReply } from '@/app/api/chat/fast-catalog-reply';
import { UUID_PATTERN } from '@/lib/chatwoot/product-card-uuid-pattern';
import { comparisonPriceOrder } from '@/lib/ekaette-shopping/comparison-price-order';
import type { compileShoppingIntent } from './compile-shopping-intent';

export function attachShoppingProductIds(
  intent: ReturnType<typeof compileShoppingIntent>,
  reply: Pick<FastCatalogReply, 'events' | 'targetProductIds' | 'suggestion'>
) {
  if (!intent || intent.compareWithMissingReference) return intent?.state;
  const productIds =
    reply.targetProductIds ??
    reply.events.flatMap(({ products }) => products.map(({ id }) => id));
  const complete =
    productIds.length === intent.targets.length &&
    productIds.every((id) => UUID_PATTERN.test(id));
  const suggestion =
    reply.suggestion ??
    (complete &&
    intent.carriedSuggestion &&
    productIds.every((id, index) => intent.productIdFor(index) === id)
      ? intent.carriedSuggestion
      : undefined);
  const state = suggestion
    ? {
        ...intent.state,
        suggestion,
        focusedIndex: suggestion.index,
      }
    : intent.state;
  return complete
    ? {
        ...state,
        productIds,
        ...comparisonPriceOrder(
          productIds,
          reply.events.flatMap((event) => event.products)
        ),
      }
    : state;
}
