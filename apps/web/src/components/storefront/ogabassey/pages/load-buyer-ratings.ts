import type { StorefrontTransformedOrder } from '@baci/shared';
import { createClient } from '@/lib/supabase/client';
import {
  type BuyerRating,
  type BuyerScope,
  isBuyerRating,
} from './is-buyer-rating';
export async function loadBuyerRatings(scope: BuyerScope) {
  const [response, { data, error }] = await Promise.all([
    fetch(
      '/api/storefront/orders?merchantSlug=' +
        encodeURIComponent(scope.merchantSlug),
      { cache: 'no-store' }
    ),
    createClient().rpc('my_storefront_ratings', {
      p_customer_id: scope.customerId,
      p_merchant_id: scope.merchantId,
    }),
  ]);
  if (!response.ok || error || !Array.isArray(data)) {
    throw new Error('Could not load ratings');
  }
  const { orders }: { orders: StorefrontTransformedOrder[] } =
    await response.json();
  const products = new Map(
    orders.flatMap((order) =>
      (order.items ?? []).map((item) => [item.product_id, item] as const)
    )
  );
  const blocked: { product_id: string }[] = [];
  const receipts: BuyerRating[] = [];
  for (const entry of data) {
    if (
      entry?.already_reviewed === true &&
      typeof entry.product_id === 'string' &&
      entry.product_id
    ) {
      blocked.push({ product_id: entry.product_id });
      continue;
    }
    if (!isBuyerRating(entry)) throw new Error('Invalid rating receipt');
    receipts.push(entry);
  }
  const reviews = receipts.map((review) => {
    const item = products.get(review.product_id);
    return {
      ...review,
      products: item
        ? {
            name: item.name,
            images: [
              item.image ||
                item.image_url ||
                item.product_image ||
                '/placeholder.png',
            ],
          }
        : undefined,
    };
  });
  return { orders, reviews, blocked };
}
