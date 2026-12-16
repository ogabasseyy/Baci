import type { StorefrontTransformedOrder } from '@baci/shared';
import type { BuyerRating } from './is-buyer-rating';

type RatingOrder = Pick<
  StorefrontTransformedOrder,
  'created_at' | 'id' | 'items' | 'payment_status' | 'shipping_status'
>;

export function reviewableItems(
  orders: RatingOrder[],
  reviews: Pick<BuyerRating, 'product_id'>[]
) {
  const seen = new Set(reviews.map((review) => review.product_id));
  return orders
    .filter(
      (order) =>
        order.shipping_status === 'delivered' && order.payment_status === 'paid'
    )
    .flatMap((order) =>
      (order.items ?? [])
        .filter((item) => {
          if (!item.product_id || seen.has(item.product_id)) return false;
          seen.add(item.product_id);
          return true;
        })
        .map((item) => ({
          ...item,
          orderDate: order.created_at,
          orderId: order.id,
          image:
            item.image ||
            item.image_url ||
            item.product_image ||
            '/placeholder.png',
        }))
    );
}
