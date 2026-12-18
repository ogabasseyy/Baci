import type { RichPaidOrder } from '@/lib/payments/paid-order-side-effect-types';
import { captureServerCheckoutPaymentCompleted } from '@/lib/posthog/capture-server-checkout-payment-completed';

function sumRichOrderItemCount(
  items: RichPaidOrder['order_items']
): number | undefined {
  if (!Array.isArray(items) || items.length === 0) {
    return undefined;
  }
  const total = items.reduce((count, item) => {
    const qty = typeof item?.quantity === 'number' ? item.quantity : 0;
    return count + (qty > 0 ? qty : 0);
  }, 0);
  return total > 0 ? total : undefined;
}

/**
 * Maps a normalized `RichPaidOrder` snapshot to canonical server
 * `payment_completed` telemetry after payment and inventory confirmation.
 */
export function captureRichPaidOrderPaymentCompleted(
  order: RichPaidOrder,
  options: {
    gateway?: string | null;
    paidAt?: unknown;
    reference?: string | null;
  }
): Promise<boolean> {
  return captureServerCheckoutPaymentCompleted({
    adTracking: order.ad_tracking,
    cancelledAt: order.cancelled_at,
    createdAt: order.created_at,
    currency: order.currency,
    externalSource: order.external_source,
    gateway: options.gateway,
    importJobId: order.import_job_id,
    itemCount: sumRichOrderItemCount(order.order_items),
    merchantId: order.merchant_id,
    orderId: order.id,
    orderNumber: order.order_number,
    paidAt: options.paidAt,
    paymentMethod: order.payment_method,
    paymentStatus: order.payment_status,
    recordedByUserId: order.recorded_by_user_id,
    reference: options.reference,
    shippingStatus: order.shipping_status,
    source: order.source,
    total: order.total,
    updatedAt: order.updated_at,
  });
}
