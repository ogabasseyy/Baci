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
  const state = reply.suggestion
    ? {
        ...intent.state,
        suggestion: reply.suggestion,
        focusedIndex: reply.suggestion.index,
      }
    : intent.state;
  return productIds.length === intent.targets.length &&
    productIds.every((id) => UUID_PATTERN.test(id))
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
