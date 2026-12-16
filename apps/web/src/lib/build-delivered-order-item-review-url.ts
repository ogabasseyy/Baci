import { deriveOrderReviewToken } from '@/lib/derive-order-review-token';
import type { FulfillmentOrderItemRecord } from '@/lib/order-fulfillment-notification-types';
import { isValidUuid, sanitizeUrl } from '@/lib/sanitize-core';
import {
  type ProductPurgeCategoryRow,
  resolveProductPurgeCategorySegmentForRow,
} from '@/lib/storefront-product-purge-urls';

function unwrapJoinedProductRow(raw: unknown): ProductPurgeCategoryRow | null {
  const candidate = Array.isArray(raw) ? raw[0] : raw;
  if (typeof candidate !== 'object' || candidate === null) {
    return null;
  }
  return candidate as ProductPurgeCategoryRow;
}

export function buildDeliveredOrderItemReviewUrl(
  item: FulfillmentOrderItemRecord,
  merchantUrl: string,
  orderId?: string,
  trackingToken?: string | null
): string | undefined {
  const safeBaseUrl = sanitizeUrl(merchantUrl).replace(/\/$/, '');
  if (!safeBaseUrl) {
    return undefined;
  }

  const productRow = unwrapJoinedProductRow(item.products);
  const effectiveSlug =
    productRow?.slug?.trim() ||
    productRow?.id?.trim() ||
    item.product_id?.trim() ||
    '';

  if (!effectiveSlug) {
    return undefined;
  }

  const categorySegment = productRow
    ? resolveProductPurgeCategorySegmentForRow({
        ...productRow,
        name: productRow.name ?? item.name,
      })
    : null;

  const productPath = categorySegment
    ? `/${encodeURIComponent(categorySegment)}/${encodeURIComponent(effectiveSlug)}`
    : `/products/${encodeURIComponent(effectiveSlug)}`;
  const normalizedOrderId = orderId?.trim().toLowerCase();
  const reviewToken = deriveOrderReviewToken(normalizedOrderId, trackingToken);
  const verifiedOrderParams =
    normalizedOrderId && isValidUuid(normalizedOrderId) && reviewToken
      ? `&order=${encodeURIComponent(normalizedOrderId)}&rt=${encodeURIComponent(reviewToken)}`
      : '';
  const safeReviewUrl = sanitizeUrl(
    `${safeBaseUrl}${productPath}?review=1${verifiedOrderParams}#reviews`
  );

  return safeReviewUrl || undefined;
}
