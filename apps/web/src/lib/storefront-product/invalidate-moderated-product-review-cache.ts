import { revalidateTag } from 'next/cache';
import { revalidateProductSlugs } from '@/lib/cache-revalidation';
import { purgeStorefrontProductConfirmed } from '@/lib/storefront-product-purge';
import {
  type ProductPurgeCategoryRow,
  resolveProductPurgeCategorySegmentForRow,
} from '@/lib/storefront-product-purge-urls';

interface ReviewChange {
  merchantId: string;
  merchantSlug?: string | null;
  productId: string | null;
  product?: ProductPurgeCategoryRow | ProductPurgeCategoryRow[] | null;
  previousStatus?: string | null;
  nextStatus?: string | null;
}

// Only expire this product. A completed write must never be reported as
// failed because the cache or edge provider is unavailable.
export async function invalidateModeratedProductReviewCache(
  change: ReviewChange
) {
  const { merchantId, productId, previousStatus, nextStatus } = change;
  const affectsPublishedReviews =
    previousStatus === 'approved' || nextStatus === 'approved';
  const withdrawal = previousStatus === 'approved' && nextStatus !== 'approved';
  const outcome = (publicationCacheInvalidated: boolean, edge: boolean) => ({
    affectsPublishedReviews,
    publicationCacheInvalidated,
    markupWithdrawalConfirmed:
      !withdrawal || (publicationCacheInvalidated && edge),
  });
  if (!affectsPublishedReviews) return outcome(true, true);
  if (!productId || !merchantId) return outcome(false, false);
  let expired = true;
  for (const tag of [
    `reviews-${productId}`,
    `rating-stats-${productId}`,
    `product-${productId}`,
  ]) {
    try {
      revalidateTag(tag, { expire: 0 });
    } catch {
      expired = false;
    }
  }
  const product = Array.isArray(change.product)
    ? change.product[0]
    : change.product;
  const slug = product?.slug?.trim() || product?.id?.trim();
  if (!slug || !product) return outcome(false, false);
  try {
    expired =
      revalidateProductSlugs(merchantId, [slug], { expireImmediately: true }) &&
      expired;
  } catch {
    expired = false;
  }
  const merchantSlug = change.merchantSlug?.trim();
  if (!merchantSlug) return outcome(expired, false);
  try {
    const categorySegment = resolveProductPurgeCategorySegmentForRow(product);
    const purged = await purgeStorefrontProductConfirmed(merchantSlug, [
      { categorySegment, slug },
    ]);
    return outcome(expired, purged);
  } catch {
    return outcome(expired, false);
  }
}
