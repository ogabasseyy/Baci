import type { EkaetteProductSpecResult } from '@/ai/ekaette-product-research';
import { createChatPresentationEventCollector } from './create-chat-presentation-event-collector';
import type { FastCatalogReply } from './fast-catalog-reply';
import type { PhoneShoppingResult } from './phone-shopping-result';

export function presentPhoneShoppingReply(
  results: PhoneShoppingResult[],
  comparisonLines: string[],
  topic?: EkaetteProductSpecResult['topic'] | null
): FastCatalogReply {
  const lines = [...results.map(({ line }) => line), ...comparisonLines];
  const collector = createChatPresentationEventCollector();
  const cards = results.flatMap(({ products }) => products);
  const targetProductIds = results.map(({ products, recheckedProductId }) =>
    products.length === 1 ? products[0].id : recheckedProductId
  );
  collector.capture('searchProducts', {
    products: [...new Map(cards.map((card) => [card.id, card])).values()],
  });
  if (topic) {
    for (const result of results) {
      if (result.spec) {
        lines.push(
          `${result.spec.productName}: ${result.spec.summary}\nSource: ${result.spec.source}`
        );
      } else if (result.productName) {
        lines.push(`I couldn’t verify ${topic} for ${result.productName}.`);
      }
    }
  } else if (results.length > 1 && collector.getEvents().length) {
    lines.push(
      'What matters most to you: camera, battery, gaming, or the lowest price?'
    );
  }
  return {
    events: collector.getEvents(),
    targetProductIds: targetProductIds.every((id) => id !== undefined)
      ? targetProductIds
      : [],
    text: lines.filter(Boolean).join('\n\n'),
    catalogChecked: results.some((result) => !result.catalogUnavailable),
    verifiedSources: results.flatMap(({ spec }) => (spec ? [spec.source] : [])),
  };
}
