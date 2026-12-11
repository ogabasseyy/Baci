export type CustomerOrderStatusKey =
  | 'awaiting_payment'
  | 'payment_failed'
  | 'placed'
  | 'confirmed'
  | 'shipped'
  | 'delivered'
  | 'cancelled'
  | 'returned';

export interface CustomerOrderPaymentContext {
  paymentStatus?: string | null;
  paymentMethod?: string | null;
}

const AWAITING_PAYMENT_STATUSES = new Set([
  'unpaid',
  'pending',
  'bnpl_pending',
  'partially_paid',
]);

export function getCustomerOrderStatusKey(
  shippingStatus: string | null | undefined,
  paymentContext?: CustomerOrderPaymentContext
): CustomerOrderStatusKey {
  const shipping = shippingStatus?.trim().toLowerCase();

  // Terminal order states and actual fulfillment take precedence over
  // payment collection, which can remain open after pay-on-delivery dispatch.
  switch (shipping) {
    case 'shipped':
    case 'out_for_delivery':
      return 'shipped';
    case 'delivered':
      return 'delivered';
    case 'cancelled':
    case 'canceled':
    case 'refunded':
      return 'cancelled';
    case 'returned':
      return 'returned';
  }

  const payment = paymentContext?.paymentStatus?.trim().toLowerCase();
  switch (payment) {
    case 'cancelled':
    case 'canceled':
    case 'refunded':
      return 'cancelled';
    case 'failed':
      return 'payment_failed';
  }
  if (shipping === 'payment_failed') return 'payment_failed';

  const method = paymentContext?.paymentMethod?.trim().toLowerCase();
  if (
    shipping === 'awaiting_payment' ||
    (payment &&
      AWAITING_PAYMENT_STATUSES.has(payment) &&
      method !== 'pay_on_delivery' &&
      method !== 'pod')
  ) {
    return 'awaiting_payment';
  }
  return shipping === 'processing' || shipping === 'confirmed'
    ? 'confirmed'
    : 'placed';
}
