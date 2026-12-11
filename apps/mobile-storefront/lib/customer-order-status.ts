import {
  CUSTOMER_ORDER_PROGRESS_STEPS,
  CUSTOMER_ORDER_STATUS_META,
  CUSTOMER_ORDER_STATUS_PALETTES,
  type CustomerOrderPaymentContext,
  type CustomerOrderProgressState,
  type CustomerOrderStatusKey,
  type CustomerOrderStatusMeta,
  type CustomerOrderStatusPalette,
} from './customer-order-status-constants';

export {
  CUSTOMER_ORDER_PROGRESS_STEPS,
  type CustomerOrderPaymentContext,
  type CustomerOrderProgressState,
  type CustomerOrderStatusIconName,
  type CustomerOrderStatusKey,
  type CustomerOrderStatusMeta,
  type CustomerOrderStatusPalette,
} from './customer-order-status-constants';

const UNPAID_ORDER_PAYMENT_STATUSES = new Set([
  'unpaid',
  'pending',
  'bnpl_pending',
  'partially_paid',
]);

function isPayOnDeliveryMethod(method: string | null | undefined): boolean {
  const normalized = method?.trim().toLowerCase();
  return normalized === 'pay_on_delivery' || normalized === 'pod';
}

export function getCustomerOrderStatusKey(
  status: string | null | undefined,
  paymentContext?: CustomerOrderPaymentContext
): CustomerOrderStatusKey {
  switch (status) {
    case 'awaiting_payment':
      return 'awaiting_payment';
    case 'payment_failed':
      return 'payment_failed';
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
    case 'processing':
    case 'confirmed':
      return 'confirmed';
    default: {
      const paymentStatus = paymentContext?.paymentStatus?.trim().toLowerCase();
      if (
        paymentStatus === 'cancelled' ||
        paymentStatus === 'canceled' ||
        paymentStatus === 'refunded'
      ) {
        return 'cancelled';
      }
      if (paymentStatus === 'failed') {
        return 'payment_failed';
      }
      if (
        paymentStatus &&
        UNPAID_ORDER_PAYMENT_STATUSES.has(paymentStatus) &&
        !isPayOnDeliveryMethod(paymentContext?.paymentMethod)
      ) {
        return 'awaiting_payment';
      }
      return 'placed';
    }
  }
}

// Personalize the merchant-referencing copy with the store's name when known,
// e.g. "Ogabassey has confirmed your order…" instead of "The merchant has…".
// Falls back to the generic "the merchant" wording when no name is available.
function withMerchantName(
  meta: CustomerOrderStatusMeta,
  merchantName?: string | null
): CustomerOrderStatusMeta {
  const name = merchantName?.trim();
  if (!name) {
    return meta;
  }
  if (meta.key === 'confirmed') {
    return {
      ...meta,
      description: `${name} has confirmed your order and is getting it ready.`,
    };
  }
  if (meta.key === 'shipped') {
    return {
      ...meta,
      description: `Your order has left ${name} and is heading to you.`,
    };
  }
  return meta;
}

export function getCustomerOrderStatusMeta(
  status: string | null | undefined,
  merchantName?: string | null,
  paymentContext?: CustomerOrderPaymentContext
): CustomerOrderStatusMeta {
  const meta =
    CUSTOMER_ORDER_STATUS_META[
      getCustomerOrderStatusKey(status, paymentContext)
    ];
  return withMerchantName(meta, merchantName);
}

export function getCustomerOrderStatusPalette(
  status: string | null | undefined,
  paymentContext?: CustomerOrderPaymentContext
): CustomerOrderStatusPalette {
  return CUSTOMER_ORDER_STATUS_PALETTES[
    getCustomerOrderStatusKey(status, paymentContext)
  ];
}

export function getCustomerOrderProgressIndex(
  status: string | null | undefined,
  paymentContext?: CustomerOrderPaymentContext
): number {
  const key = getCustomerOrderStatusKey(status, paymentContext);

  switch (key) {
    case 'placed':
      return 0;
    case 'confirmed':
      return 1;
    case 'shipped':
      return 2;
    case 'delivered':
      return 3;
    default:
      return -1;
  }
}

export function getCustomerOrderProgressState(
  status: string | null | undefined,
  stepKey: (typeof CUSTOMER_ORDER_PROGRESS_STEPS)[number]['key'],
  paymentContext?: CustomerOrderPaymentContext
): CustomerOrderProgressState {
  const currentIndex = getCustomerOrderProgressIndex(status, paymentContext);
  const stepIndex = CUSTOMER_ORDER_PROGRESS_STEPS.findIndex(
    (step) => step.key === stepKey
  );

  if (currentIndex < 0) {
    return 'upcoming';
  }
  if (stepIndex < currentIndex) {
    return 'completed';
  }
  if (stepIndex === currentIndex) {
    return 'current';
  }
  return 'upcoming';
}

export function isCustomerOrderClosed(
  status: string | null | undefined
): boolean {
  const key = getCustomerOrderStatusKey(status);
  return key === 'cancelled' || key === 'returned';
}
