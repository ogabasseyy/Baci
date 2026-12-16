import { buildDeliveredOrderItemReviewUrl } from '@/lib/build-delivered-order-item-review-url';
import { logger } from '@/lib/logger';
import type {
  FulfillmentOrderRecord,
  MerchantRecord,
  OrderFulfillmentNotificationResult,
} from '@/lib/order-fulfillment-notification-types';
import { sanitizeUrl } from '@/lib/sanitize-core';

function resolvePrimaryCustomDomainOrigin(
  domains: MerchantRecord['domains']
): string | null {
  if (!Array.isArray(domains) || domains.length === 0) {
    return null;
  }
  const activeDomains = domains.filter(
    (entry) =>
      entry.status === 'active' &&
      typeof entry.domain === 'string' &&
      entry.domain.trim().length > 0
  );
  const preferred =
    activeDomains.find((entry) => entry.is_primary) ?? activeDomains[0];
  if (!preferred) {
    return null;
  }
  const cleanedHost = preferred.domain
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '');
  const safeOrigin = sanitizeUrl(`https://${cleanedHost}`);
  return safeOrigin ? safeOrigin.replace(/\/$/, '') : null;
}

export function buildMerchantEmailContext(merchant: MerchantRecord) {
  const rootDomain = process.env.NEXT_PUBLIC_ROOT_DOMAIN || 'usebaci.com';
  const customOrigin = resolvePrimaryCustomDomainOrigin(merchant.domains);
  return {
    merchantUrl: customOrigin ?? `https://${merchant.slug}.${rootDomain}`,
    replyToEmail:
      merchant.support_email ||
      merchant.email ||
      `support@${merchant.slug}.${rootDomain}`,
    rootDomain,
  };
}

export function handleFulfillmentEmailFailure(
  emailResult: {
    deliveryOutcome?: 'unknown';
    error?: string;
    success: boolean;
  },
  orderId: string,
  fallbackMessage: string
): OrderFulfillmentNotificationResult {
  const error = emailResult.error || fallbackMessage;
  logger.error({ message: fallbackMessage, error, orderId });
  return {
    status: 'failed',
    error,
    details: emailResult.error,
    ...(emailResult.deliveryOutcome
      ? { deliveryOutcome: emailResult.deliveryOutcome }
      : {}),
  };
}

export function buildFulfillmentTrackingUrl(
  rootDomain: string,
  merchantSlug: string,
  order: FulfillmentOrderRecord,
  trackingNumber?: string
): string | undefined {
  if (order.tracking_token) {
    return `https://${merchantSlug}.${rootDomain}/track-order?token=${encodeURIComponent(order.tracking_token)}`;
  }
  if (trackingNumber) {
    return `https://${rootDomain}/track/${encodeURIComponent(trackingNumber)}`;
  }
  return undefined;
}

export function getFulfillmentOrderNumber(
  order: FulfillmentOrderRecord
): string {
  return order.order_number || order.id.slice(0, 8).toUpperCase();
}

export function getFulfillmentOrderItems(
  order: FulfillmentOrderRecord,
  options?: { includeReviewUrls?: boolean; merchantUrl?: string }
) {
  return (
    order.order_items?.map((item) => {
      const reviewUrl =
        options?.includeReviewUrls && options.merchantUrl
          ? buildDeliveredOrderItemReviewUrl(
              item,
              options.merchantUrl,
              order.id,
              order.tracking_token
            )
          : undefined;

      return {
        name: item.name || 'Product',
        quantity: item.quantity ?? 1,
        ...(reviewUrl ? { reviewUrl } : {}),
      };
    }) || []
  );
}
