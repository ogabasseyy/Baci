import { createHmac } from 'node:crypto';
import { isValidUuid } from '@/lib/sanitize-core';

export function deriveOrderReviewToken(
  orderId?: string | null,
  trackingToken?: string | null
): string | undefined {
  const normalizedOrderId = orderId?.trim().toLowerCase();
  const normalizedTrackingToken = trackingToken?.trim();
  if (
    !normalizedOrderId ||
    !isValidUuid(normalizedOrderId) ||
    !normalizedTrackingToken
  ) {
    return undefined;
  }

  return createHmac('sha256', Buffer.from(normalizedTrackingToken, 'utf8'))
    .update(`baci-product-review:v1:${normalizedOrderId}`, 'utf8')
    .digest('hex');
}
