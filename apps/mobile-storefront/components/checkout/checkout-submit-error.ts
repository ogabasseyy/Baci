import { router } from 'expo-router';
import { Alert } from 'react-native';
import type { PaymentMethodType } from '@/components/checkout/PaymentMethodSelector';
import { trackCheckoutPaymentFailed, trackError } from '@/services/analytics';
import { OrderError } from '@/services/orders';
import { useCartStore } from '@/stores/cart-store';
import { selectRejectedVoucherLineIds } from './select-rejected-voucher-lines';

// Quiz-voucher rejection codes whose zero-priced cart line should be pruned on
// failure. Mirrors web checkout (`checkout-order-error-message.ts`). Excludes
// auth-required, quantity-invalid, config-missing and the multi-voucher
// conflict (`quiz_voucher_multiple`) — those leave a still-valid voucher that
// pruning would silently discard.
const QUIZ_VOUCHER_REJECTION_CODES = new Set([
  'quiz_voucher_award_invalid_type',
  'quiz_voucher_award_not_approved',
  'quiz_voucher_award_not_found',
  'quiz_voucher_invalid',
  'quiz_voucher_order_item_not_found',
  'quiz_voucher_token_expired',
  'quiz_voucher_token_invalid',
]);

// The orders API surfaces the specific voucher code in `error.details`
// (`details ?? code`); `error.code` itself is the generic 'VALIDATION_ERROR'.
function getQuizVoucherRejectionCode(error: OrderError): string | undefined {
  const raw = error.details;
  if (typeof raw !== 'string') return undefined;
  const code = raw.trim().toLowerCase();
  return QUIZ_VOUCHER_REJECTION_CODES.has(code) ? code : undefined;
}

// Without this, an expired/consumed voucher's zero-priced line stays in the
// cart and re-fails every subsequent checkout with no path back except manual
// removal. Prune ONLY the rejected voucher line (identified by the server) so a
// multi-prize cart never loses a still-valid voucher; see
// selectRejectedVoucherLineIds for the full policy.
function pruneRejectedQuizVoucherLines(error: OrderError): void {
  const cart = useCartStore.getState();
  const idsToPrune = selectRejectedVoucherLineIds(cart.items, {
    isRejection: Boolean(getQuizVoucherRejectionCode(error)),
    rejectedVoucherToken:
      typeof error.rejectedVoucherToken === 'string'
        ? error.rejectedVoucherToken
        : null,
  });
  for (const id of idsToPrune) {
    cart.removeItem(id);
  }
}

// Raised before an order exists or a provider flow starts: offline clients,
// invalid carts, expired sessions, order-creation conflicts (a reusable
// order that changed, or a duplicate idempotent submission), and every
// createOrder transport/server failure (timeouts, exhausted retries, 5xx,
// unparseable responses, merchant lookups) are not payment declines and must
// not enter the funnel as payment_failed. Only codes raised after a payment
// flow actually opened (i.e. after payment_started) record a funnel payment
// failure.
const PRE_ORDER_ERROR_CODES = new Set([
  'NETWORK_ERROR',
  'VALIDATION_ERROR',
  'AUTH_ERROR',
  'CHECKOUT_IDEMPOTENCY_CONFLICT',
  'CHECKOUT_ORDER_NOT_REUSABLE',
  'TIMEOUT_ERROR',
  'RETRY_EXHAUSTED',
  'SERVER_ERROR',
  'UNKNOWN_ERROR',
  'NOT_FOUND',
  // Malformed or version-skewed order API success payloads surface before
  // any provider initialization, even when the server committed the order.
  'RESPONSE_PARSE_ERROR',
  'RESPONSE_VALIDATION_ERROR',
]);

// Provider initialization failures (rejected/timed-out Paystack, Korapay,
// DVA, Klump, or crypto initialize calls, including malformed initialize
// responses). The order already exists when these throw, but every
// initializer emits payment_started only after a successful initialization,
// so no payment flow opened and a funnel failure would be unmatched. The
// diagnostic trackError below still fires; only the funnel event is
// suppressed.
const PRE_START_ERROR_CODES = new Set([
  'PAYMENT_INIT_ERROR',
  'PAYMENT_INIT_TIMEOUT',
]);

const REQUOTE_CODES = new Set([
  'INTERNATIONAL_QUOTE_DESTINATION_MISMATCH',
  'INTERNATIONAL_QUOTE_EXPIRED',
  'INTERNATIONAL_QUOTE_ORDER_MISMATCH',
  'INTERNATIONAL_QUOTE_PROVIDER_MISMATCH',
  'INTERNATIONAL_QUOTE_REQUEST_MISSING',
  'SHIPPING_QUOTE_REQUIRED',
]);

// A merchant mismatch signals that the quote belongs to another storefront,
// not that this customer's address quote merely expired. Keep it on the hard
// failure path rather than silently creating a fresh quote under this host.

// A quote lookup failure is returned as a 500 and intentionally stays on the
// generic pre-order error path. A transient server failure is not evidence that
// the saved quote is invalid, so do not discard it and trigger another carrier
// request automatically.

export function handleCheckoutSubmitError(
  error: unknown,
  selectedPayment: PaymentMethodType,
  // Committed order id when createOrder succeeded before the failure
  // (e.g. a provider-init throw): threading it lets the funnel failure
  // serialize behind order_created and join to the order instead of
  // arriving first with an undefined id.
  orderId?: string,
  onShippingQuoteRejected?: () => boolean | undefined
) {
  if (error instanceof OrderError) {
    const quoteCode =
      error.code === 'VALIDATION_ERROR' && typeof error.details === 'string'
        ? error.details.toUpperCase()
        : '';
    if (!orderId && REQUOTE_CODES.has(quoteCode)) {
      const shouldRetryQuote = onShippingQuoteRejected?.() !== false;
      trackError(
        'checkout_shipping_quote_rejected',
        shouldRetryQuote
          ? 'Delivery quote rejected before order creation'
          : 'Repeated delivery quote rejection stopped auto-requote loop',
        {
          error_code: quoteCode,
          payment_method: selectedPayment,
          ...(shouldRetryQuote ? {} : { requote_loop_blocked: true }),
        }
      );
      Alert.alert(
        shouldRetryQuote
          ? 'Delivery quote changed'
          : 'Unable to verify delivery quote',
        shouldRetryQuote
          ? 'Review your delivery details and select a fresh shipping quote before placing your order.'
          : 'Your delivery quote could not be verified after retrying. Please pick another delivery method or contact support.',
        [{ text: 'OK' }]
      );
      return;
    }
    if (
      !PRE_ORDER_ERROR_CODES.has(error.code) &&
      !PRE_START_ERROR_CODES.has(error.code)
    ) {
      void trackCheckoutPaymentFailed(error.code, orderId, selectedPayment);
    }
    trackError('checkout_failed', error.message, {
      step: 'place_order',
      paymentMethod: selectedPayment,
      errorCode: error.code,
    });

    pruneRejectedQuizVoucherLines(error);

    if (error.code === 'CHECKOUT_ORDER_NOT_REUSABLE') {
      Alert.alert(
        'Check your existing order',
        'This checkout is already linked to an order whose status or details have changed. Check your orders, or start a new checkout if that order was cancelled and you still want these items.',
        [
          { text: 'View orders', onPress: () => router.push('/orders') },
          {
            text: 'Start a new checkout',
            onPress: () => useCartStore.getState().advanceCheckoutGeneration(),
          },
          { text: 'Close', style: 'cancel' },
        ]
      );
      return;
    }
    if (error.code === 'CHECKOUT_IDEMPOTENCY_CONFLICT') {
      Alert.alert(
        'Check your existing order',
        'This checkout is already linked to an order whose status or details have changed. Check your orders before starting another purchase. If you checked out as a guest, use your order email or contact support.',
        [
          { text: 'View orders', onPress: () => router.push('/orders') },
          { text: 'Close', style: 'cancel' },
        ]
      );
      return;
    }
    if (error.code === 'NETWORK_ERROR') {
      Alert.alert(
        'No Connection',
        'Please check your internet connection and try again.',
        [{ text: 'OK' }]
      );
      return;
    }
    if (error.code === 'VALIDATION_ERROR') {
      Alert.alert(
        'Invalid Information',
        error.message || 'Please check your order details and try again.',
        [{ text: 'OK' }]
      );
      return;
    }
    if (error.code === 'AUTH_ERROR') {
      Alert.alert(
        'Session Expired',
        'Please sign in again to complete your order.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Sign In',
            onPress: () => router.push('/auth/login?reauth=1'),
          },
        ]
      );
      return;
    }
    Alert.alert(
      'Order Failed',
      error.message || 'Something went wrong. Please try again.',
      [{ text: 'OK' }]
    );
    return;
  }

  trackError(
    'checkout_failed',
    error instanceof Error ? error.message : 'Unknown error',
    { step: 'place_order', paymentMethod: selectedPayment }
  );
  // A non-OrderError (e.g. an ordinary throw from the preceding
  // repriceCartItems call) carries no evidence that an order or payment
  // attempt started, so it must not enter the funnel as payment_failed —
  // payment-stage failures arrive as OrderError codes instead.
  Alert.alert('Error', 'Failed to place order. Please try again.', [
    { text: 'OK' },
  ]);
}
