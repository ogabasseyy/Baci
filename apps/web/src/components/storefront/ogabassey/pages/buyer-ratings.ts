import type { StorefrontTransformedOrder } from '@baci/shared';
import { createClient } from '@/lib/supabase/client';
import type { ReviewRatingProduct } from './review-rating-dialog';

export interface BuyerRating {
  id: string;
  product_id: string;
  rating: number;
  status: string;
  created_at: string;
  products?: { name: string; images: string[] };
}

export interface BuyerScope {
  customerId: string;
  merchantId: string;
  merchantSlug: string;
}

function params(scope: BuyerScope) {
  return { p_customer_id: scope.customerId, p_merchant_id: scope.merchantId };
}

export async function loadBuyerRatings(scope: BuyerScope) {
  const [response, { data, error }] = await Promise.all([
    fetch(
      '/api/storefront/orders?merchantSlug=' +
        encodeURIComponent(scope.merchantSlug),
      { cache: 'no-store' }
    ),
    createClient().rpc('my_storefront_ratings', params(scope)),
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
  const reviews = (data as BuyerRating[]).map((review) => {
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
  return { orders, reviews };
}

export async function submitBuyerRating(
  scope: BuyerScope,
  product: ReviewRatingProduct,
  rating: number
): Promise<BuyerRating | null> {
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return null;
  const { data, error } = await createClient().rpc('rate_delivered_product', {
    ...params(scope),
    p_product_id: product.id,
    p_rating: rating,
  });
  if (
    error ||
    !data ||
    data.product_id !== product.id ||
    data.rating !== rating
  )
    return null;
  return { ...data, products: { name: product.name, images: [product.image] } };
}
