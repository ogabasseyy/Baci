import { createClient } from '@/lib/supabase/client';
import {
  type BuyerRating,
  type BuyerScope,
  isBuyerRating,
} from './is-buyer-rating';
import type { ReviewRatingProduct } from './review-rating-dialog';
export async function submitBuyerRating(
  scope: BuyerScope,
  product: ReviewRatingProduct,
  rating: number
): Promise<BuyerRating | 'already-reviewed' | null> {
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return null;
  const { data, error } = await createClient().rpc('rate_delivered_product', {
    p_customer_id: scope.customerId,
    p_merchant_id: scope.merchantId,
    p_product_id: product.id,
    p_rating: rating,
  });
  if (
    !error &&
    data?.product_id === product.id &&
    data?.already_reviewed === true
  ) {
    return 'already-reviewed';
  }
  if (
    error ||
    !isBuyerRating(data) ||
    data.product_id !== product.id ||
    data.rating !== rating
  )
    return null;
  return { ...data, products: { name: product.name, images: [product.image] } };
}
