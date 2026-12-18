import type { OrderFulfillmentNotificationEventType } from '@/lib/order-fulfillment-notification-types';

const DELIVERED_ORDER_PRODUCT_EMBED =
  'products:product_id(id, slug, category, categories:category_id(slug, is_active), product_categories(category_id, categories(slug, is_active)))';

export function buildFulfillmentOrderSelectQuery(
  baseQuery: string,
  eventType: OrderFulfillmentNotificationEventType
): string {
  if (
    eventType === 'order_delivered' &&
    baseQuery.includes('order_items(') &&
    !baseQuery.includes('products:product_id')
  ) {
    return baseQuery.replace(
      'order_items(',
      `order_items(${DELIVERED_ORDER_PRODUCT_EMBED}, `
    );
  }
  return baseQuery;
}
