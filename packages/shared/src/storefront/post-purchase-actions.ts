const RECEIPT_READY_SHIPPING_STATUSES = new Set(['shipped', 'delivered']);
const RIDER_CONTACT_SHIPPING_STATUSES = new Set([
  'shipped',
  'out_for_delivery',
]);
const CANCELLABLE_SHIPPING_STATUSES = new Set(['pending', 'processing']);

export const BACI_GOOGLE_REVIEW_URL = 'https://g.page/r/CR1gsFYL8eu9EBM/review';

/**
 * Selectable reasons shown to a customer cancelling their own order.
 * `Other` is the free-text escape hatch.
 */
export const CUSTOMER_CANCELLATION_REASONS = [
  'Changed my mind',
  'Ordered by mistake',
  'Found a better price',
  'Item no longer needed',
  'Other',
] as const;

export type CustomerCancellationReason =
  (typeof CUSTOMER_CANCELLATION_REASONS)[number];

function normalizeStatus(value: string | null | undefined) {
  return value?.trim().toLowerCase().replace(/\s+/g, '_') ?? '';
}

export function isStorefrontReceiptAvailable(input: {
  paymentStatus: string | null | undefined;
  shippingStatus: string | null | undefined;
}) {
  return (
    normalizeStatus(input.paymentStatus) === 'paid' &&
    RECEIPT_READY_SHIPPING_STATUSES.has(normalizeStatus(input.shippingStatus))
  );
}

export function canShowStorefrontRiderContact(
  shippingStatus: string | null | undefined
) {
  return RIDER_CONTACT_SHIPPING_STATUSES.has(normalizeStatus(shippingStatus));
}

export function canLeaveStorefrontGoogleReview(
  shippingStatus: string | null | undefined
) {
  return normalizeStatus(shippingStatus) === 'delivered';
}

export function canRequestStorefrontOrderReturn(
  shippingStatus: string | null | undefined
) {
  return normalizeStatus(shippingStatus) === 'delivered';
}

/**
 * Coarse UI fallback for whether a customer can still cancel an order before
 * shipping. Any payment method and non-refunded payment status is eligible
 * strictly before shipment (`pending` / `processing`); server-side
 * `customer_order_can_cancel` / `get_order_tracking.can_cancel` remains the
 * single source of truth for concurrency and financial flight locks.
 */
export function canCancelStorefrontOrder(input: {
  shippingStatus: string | null | undefined;
  paymentStatus: string | null | undefined;
}) {
  return (
    CANCELLABLE_SHIPPING_STATUSES.has(normalizeStatus(input.shippingStatus)) &&
    normalizeStatus(input.paymentStatus) !== 'refunded'
  );
}
