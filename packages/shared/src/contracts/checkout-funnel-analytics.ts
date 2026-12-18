import {
  type AnalyticsProperties,
  compactAnalyticsProperties,
} from './ecommerce-analytics';

/**
 * Stable events for the storefront checkout funnel. Keep these names lowercase
 * and immutable so the same funnel can be used across web and mobile.
 */
export const CHECKOUT_FUNNEL_EVENTS = {
  progress: 'checkout_progress',
  checkoutStarted: 'checkout_started',
  checkoutStepCompleted: 'checkout_step_completed',
  paymentMethodSelected: 'checkout_payment_method_selected',
  orderCreated: 'order_created',
  invoiceGenerated: 'invoice_generated',
  paymentStarted: 'payment_started',
  paymentCompleted: 'payment_completed',
  paymentFailed: 'payment_failed',
} as const;

export type CheckoutFunnelEventName =
  (typeof CHECKOUT_FUNNEL_EVENTS)[keyof typeof CHECKOUT_FUNNEL_EVENTS];

export const POSTHOG_DISTINCT_ID_REGEX = /^[A-Za-z0-9:._-]{1,128}$/;

export function normalizePostHogDistinctId(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  if (
    !trimmed ||
    trimmed.includes('@') ||
    !POSTHOG_DISTINCT_ID_REGEX.test(trimmed)
  ) {
    return undefined;
  }
  return trimmed;
}

export function extractPostHogDistinctIdFromAdTracking(
  adTracking: unknown
): string | undefined {
  if (
    !adTracking ||
    typeof adTracking !== 'object' ||
    Array.isArray(adTracking)
  ) {
    return undefined;
  }
  return normalizePostHogDistinctId(
    (adTracking as Record<string, unknown>).posthog_distinct_id
  );
}

export type CheckoutPaymentIntent =
  | 'pay_now'
  | 'installments'
  | 'proforma_invoice'
  | 'pay_for_me'
  | 'pay_on_delivery';

export interface CheckoutFunnelPropertiesInput {
  channel?: string;
  checkoutStep?: string;
  currency?: string;
  durationMs?: number;
  itemCount?: number;
  orderId?: string;
  orderNumber?: string;
  properties?: AnalyticsProperties;
  paymentIntent?: CheckoutPaymentIntent;
  paymentMethod?: string;
  paymentStatus?: string;
  reason?: string;
  reference?: string;
  source?: string;
  subtotal?: number;
  tax?: number;
  total?: number;
  shipping?: number;
  value?: number;
}

/**
 * Returns the one property shape shared by every checkout event. `event_version`
 * makes future migrations explicit, while `app_surface` is stamped by each
 * platform's capture adapter and is intentionally not accepted here.
 */
export function buildCheckoutFunnelProperties(
  input: CheckoutFunnelPropertiesInput
): AnalyticsProperties {
  return compactAnalyticsProperties({
    ...input.properties,
    channel: input.channel,
    checkout_flow: 'storefront',
    checkout_step: input.checkoutStep,
    currency: input.currency || 'NGN',
    duration_ms: input.durationMs,
    event_version: 1,
    item_count: input.itemCount,
    order_id: input.orderId,
    order_number: input.orderNumber,
    payment_intent: input.paymentIntent,
    payment_method: input.paymentMethod,
    payment_status: input.paymentStatus,
    reason: input.reason,
    reference: input.reference,
    source: input.source,
    subtotal: input.subtotal,
    tax: input.tax,
    total: input.total,
    shipping: input.shipping,
    value: input.value ?? input.total,
  });
}

/**
 * Server payment methods proving the server actually finalized coverage to
 * value (mirrors /api/orders responseOrder). Only these may override the
 * shopper-selected gateway in funnel attribution. Any other server value
 * (notably the persisted `card` normalization for ordinary Paystack/Korapay
 * checkouts) keeps the selected gateway so creation and start/completion
 * share one method.
 */
export const COVERAGE_FINALIZED_PAYMENT_METHODS: ReadonlySet<string> = new Set([
  'store_credit',
  'savings',
  'wallet',
  'quiz_voucher',
]);

/**
 * Resolves the payment method to attribute an order_created event to. The
 * server is authoritative only when it finalized coverage (see
 * {@link COVERAGE_FINALIZED_PAYMENT_METHODS}); every other mismatch keeps
 * the selected method so the creation event stays in the funnel the shopper
 * started.
 */
export function resolveFinalizedCheckoutPaymentMethod(
  serverPaymentMethod: string | undefined,
  selectedPaymentMethod: string
): string {
  const finalized = (serverPaymentMethod ?? '').trim();
  if (finalized !== '' && COVERAGE_FINALIZED_PAYMENT_METHODS.has(finalized))
    return finalized;
  return selectedPaymentMethod;
}

export const NON_STOREFRONT_ORDER_SOURCES: ReadonlySet<string> = new Set([
  'admin',
  'facebook',
  'instagram',
  'jiji',
  'jumia',
  'konga',
  'manual',
  'phone',
  'physical',
  'pos',
  'staff',
  'staff_entry',
  'tiktok',
  'whatsapp',
]);

export const VERIFIED_SETTLEMENT_PAYMENT_STATUSES: ReadonlySet<string> =
  new Set(['paid', 'bnpl_approved']);

export function normalizePaymentStatus(paymentStatus: unknown): string {
  return typeof paymentStatus === 'string'
    ? paymentStatus.trim().toLowerCase()
    : '';
}

export function isVerifiedSettlementPaymentStatus(
  paymentStatus: unknown
): boolean {
  return VERIFIED_SETTLEMENT_PAYMENT_STATUSES.has(
    normalizePaymentStatus(paymentStatus)
  );
}

export function isExcludedStorefrontOrderSource(input: {
  source?: unknown;
  externalSource?: unknown;
  importJobId?: unknown;
  recordedByUserId?: unknown;
}): boolean {
  const hasNonEmptyString = (value: unknown) =>
    typeof value === 'string' && value.trim().length > 0;
  if (
    hasNonEmptyString(input.externalSource) ||
    hasNonEmptyString(input.importJobId) ||
    hasNonEmptyString(input.recordedByUserId)
  ) {
    return true;
  }
  const normalizedSource =
    typeof input.source === 'string' ? input.source.trim().toLowerCase() : '';
  return Boolean(
    normalizedSource && NON_STOREFRONT_ORDER_SOURCES.has(normalizedSource)
  );
}

export function isProformaInvoicePaymentMethod(
  paymentMethod: unknown
): boolean {
  return (
    typeof paymentMethod === 'string' &&
    paymentMethod.trim().toLowerCase() === 'invoice'
  );
}

export function isCancelledOrRefundedOrderState(input: {
  paymentStatus?: unknown;
  shippingStatus?: unknown;
  cancelledAt?: unknown;
}): boolean {
  if (typeof input.cancelledAt === 'string' && input.cancelledAt.trim()) {
    return true;
  }
  const normalizedPayment = normalizePaymentStatus(input.paymentStatus);
  const normalizedShipping = normalizePaymentStatus(input.shippingStatus);
  return (
    normalizedPayment === 'cancelled' ||
    normalizedPayment === 'canceled' ||
    normalizedPayment === 'refunded' ||
    normalizedShipping === 'cancelled' ||
    normalizedShipping === 'canceled' ||
    normalizedShipping === 'refunded'
  );
}

export function getCheckoutPaymentIntent(
  paymentMethod: string
): CheckoutPaymentIntent | undefined {
  switch (paymentMethod.trim().toLowerCase()) {
    case 'oxygen':
    case 'credpal':
    case 'credit_direct':
    case 'klump':
      return 'installments';
    case 'invoice':
      return 'proforma_invoice';
    case 'payforme':
      return 'pay_for_me';
    case 'pod':
    case 'pay_on_delivery':
      return 'pay_on_delivery';
    case 'card':
    case 'paystack':
    case 'korapay':
    case 'juicyway':
    case 'uba_redvault':
    case 'bank_transfer':
    case 'paypal':
    case 'wallet':
    case 'store_credit':
    case 'savings':
    case 'quiz_voucher':
      return 'pay_now';
    default:
      return undefined;
  }
}
