import type { CustomerOrderStatusKey } from '@/lib/customer-order-status';

export interface OrderDeliveryGuidanceParams {
  statusKey: CustomerOrderStatusKey;
  deliveryMethod?: string | null;
  shippingProvider?: string | null;
  shippingCity?: string | null;
  shippingState?: string | null;
  trackingNumber?: string | null;
}

export interface OrderDeliveryGuidance {
  processingText: string | null;
  deliveryText: string | null;
}

const PROVIDER_LABELS: Record<string, string> = {
  gigl: 'GIG Logistics',
  topship: 'Topship',
  dhl: 'DHL',
  fedex: 'FedEx',
  ups: 'UPS',
};

function formatShippingProvider(
  provider: string | null | undefined
): string | null {
  const trimmed = provider?.trim();
  if (!trimmed) return null;
  return PROVIDER_LABELS[trimmed.toLowerCase()] ?? trimmed;
}

function isLagosDestination(
  city?: string | null,
  state?: string | null
): boolean {
  const normalizedState = state?.trim().toLowerCase() ?? '';
  const normalizedCity = city?.trim().toLowerCase() ?? '';
  return normalizedState.includes('lagos') || normalizedCity.includes('lagos');
}

function formatDestinationLabel(
  city?: string | null,
  state?: string | null
): string | null {
  const cleanCity = city?.trim();
  const cleanState = state?.trim();
  if (cleanCity) return cleanCity;
  if (cleanState) return cleanState;
  return null;
}

export function getOrderDeliveryGuidance({
  statusKey,
  deliveryMethod,
  shippingProvider,
  shippingCity,
  shippingState,
  trackingNumber,
}: OrderDeliveryGuidanceParams): OrderDeliveryGuidance | null {
  if (
    statusKey === 'delivered' ||
    statusKey === 'cancelled' ||
    statusKey === 'returned'
  ) {
    return null;
  }

  const normalizedDeliveryMethod = deliveryMethod?.trim().toLowerCase() ?? '';
  const providerName = formatShippingProvider(shippingProvider);
  const destination = formatDestinationLabel(shippingCity, shippingState);
  const transitWindow = isLagosDestination(shippingCity, shippingState)
    ? '1–2 business days'
    : '2–5 business days';
  const hasTracking = Boolean(trackingNumber?.trim());

  if (normalizedDeliveryMethod === 'pickup') {
    const processingText =
      statusKey === 'awaiting_payment' || statusKey === 'payment_failed'
        ? 'Processing begins once payment is confirmed (usually within 1 business day).'
        : 'Orders are typically prepared within 1 business day.';
    return {
      processingText,
      deliveryText:
        'Store pickup: we will notify you as soon as your order is ready for collection.',
    };
  }

  const deliverySubject =
    normalizedDeliveryMethod === 'pickup_station'
      ? providerName
        ? `${providerName} station pickup`
        : 'Courier station pickup'
      : providerName
        ? `${providerName} delivery`
        : 'Delivery';

  const destinationSuffix = destination
    ? normalizedDeliveryMethod === 'pickup_station'
      ? ` in ${destination}`
      : ` to ${destination}`
    : '';

  if (statusKey === 'shipped') {
    return {
      processingText: hasTracking
        ? null
        : 'Your order is in transit. Tracking details will appear here as soon as available.',
      deliveryText: `${deliverySubject}${destinationSuffix}: estimated ${transitWindow} from dispatch.`,
    };
  }

  const processingText =
    statusKey === 'awaiting_payment' || statusKey === 'payment_failed'
      ? 'Processing begins once payment is confirmed (usually within 1 business day).'
      : hasTracking
        ? 'Your order is being prepared for handover to the courier.'
        : 'Orders are typically processed and dispatched within 1 business day. Tracking details appear here once shipped.';

  return {
    processingText,
    deliveryText: `${deliverySubject}${destinationSuffix}: estimated ${transitWindow} after dispatch.`,
  };
}
