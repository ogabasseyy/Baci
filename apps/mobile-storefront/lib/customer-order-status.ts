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

export type CustomerOrderProgressState = 'completed' | 'current' | 'upcoming';

export type CustomerOrderStatusIconName =
  | 'time-outline'
  | 'alert-circle-outline'
  | 'receipt-outline'
  | 'checkmark-circle-outline'
  | 'car-outline'
  | 'checkmark-done-outline'
  | 'close-circle-outline'
  | 'return-down-back-outline';

export interface CustomerOrderStatusMeta {
  key: CustomerOrderStatusKey;
  label: string;
  shortLabel: string;
  description: string;
  icon: CustomerOrderStatusIconName;
}

export interface CustomerOrderStatusPalette {
  accent: string;
  surface: string;
  border: string;
}

export const CUSTOMER_ORDER_PROGRESS_STEPS = [
  {
    key: 'placed',
    label: 'Placed',
    icon: 'receipt-outline',
  },
  {
    key: 'confirmed',
    label: 'Confirmed',
    icon: 'checkmark-circle-outline',
  },
  {
    key: 'shipped',
    label: 'Shipped',
    icon: 'car-outline',
  },
  {
    key: 'delivered',
    label: 'Delivered',
    icon: 'checkmark-done-outline',
  },
] as const;

const CUSTOMER_ORDER_STATUS_META: Record<
  CustomerOrderStatusKey,
  CustomerOrderStatusMeta
> = {
  awaiting_payment: {
    key: 'awaiting_payment',
    label: 'Awaiting payment',
    shortLabel: 'Unpaid',
    description: 'Complete payment to confirm this order.',
    icon: 'time-outline',
  },
  payment_failed: {
    key: 'payment_failed',
    label: 'Payment failed',
    shortLabel: 'Payment failed',
    description:
      'Your payment did not go through. Retry payment or cancel this order.',
    icon: 'alert-circle-outline',
  },
  placed: {
    key: 'placed',
    label: 'Order placed',
    shortLabel: 'Placed',
    description: 'We have received your order.',
    icon: 'receipt-outline',
  },
  confirmed: {
    key: 'confirmed',
    label: 'Order confirmed',
    shortLabel: 'Confirmed',
    description:
      'The merchant has confirmed your order and is getting it ready.',
    icon: 'checkmark-circle-outline',
  },
  shipped: {
    key: 'shipped',
    label: 'Shipped',
    shortLabel: 'Shipped',
    description: 'Your order has left the merchant and is heading to you.',
    icon: 'car-outline',
  },
  delivered: {
    key: 'delivered',
    label: 'Delivered',
    shortLabel: 'Delivered',
    description: 'Your order has been delivered successfully.',
    icon: 'checkmark-done-outline',
  },
  cancelled: {
    key: 'cancelled',
    label: 'Cancelled',
    shortLabel: 'Cancelled',
    description: 'This order has been cancelled.',
    icon: 'close-circle-outline',
  },
  returned: {
    key: 'returned',
    label: 'Returned',
    shortLabel: 'Returned',
    description: 'This order was returned after delivery.',
    icon: 'return-down-back-outline',
  },
};

const CUSTOMER_ORDER_STATUS_PALETTES: Record<
  CustomerOrderStatusKey,
  CustomerOrderStatusPalette
> = {
  awaiting_payment: {
    accent: '#D97706',
    surface: 'rgba(217, 119, 6, 0.12)',
    border: 'rgba(217, 119, 6, 0.24)',
  },
  payment_failed: {
    accent: '#DC2626',
    surface: 'rgba(220, 38, 38, 0.10)',
    border: 'rgba(220, 38, 38, 0.18)',
  },
  placed: {
    accent: '#DC2626',
    surface: 'rgba(220, 38, 38, 0.10)',
    border: 'rgba(220, 38, 38, 0.18)',
  },
  confirmed: {
    accent: '#2563EB',
    surface: 'rgba(37, 99, 235, 0.10)',
    border: 'rgba(37, 99, 235, 0.18)',
  },
  shipped: {
    accent: '#7C3AED',
    surface: 'rgba(124, 58, 237, 0.10)',
    border: 'rgba(124, 58, 237, 0.18)',
  },
  delivered: {
    accent: '#059669',
    surface: 'rgba(5, 150, 105, 0.10)',
    border: 'rgba(5, 150, 105, 0.18)',
  },
  cancelled: {
    accent: '#DC2626',
    surface: 'rgba(220, 38, 38, 0.10)',
    border: 'rgba(220, 38, 38, 0.18)',
  },
  returned: {
    accent: '#6B7280',
    surface: 'rgba(107, 114, 128, 0.12)',
    border: 'rgba(107, 114, 128, 0.18)',
  },
};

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
