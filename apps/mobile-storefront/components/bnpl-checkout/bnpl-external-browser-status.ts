import type { z } from 'zod';
import {
  BNPL_ORDER_CANCELLED_MESSAGE,
  BNPL_UNTRUSTED_POPUP_MESSAGE,
} from './bnpl-checkout.helpers';
import type { BNPLParamsSchema } from './bnpl-params.schema';

export const EXTERNAL_STATUS_TIMEOUT_MS = 15_000;
export const EXTERNAL_STATUS_PENDING_NOTICE =
  'Payment is still pending confirmation. If you just completed checkout in your browser, wait a moment and tap Check Payment Status.';
export const EXTERNAL_STATUS_RETRY_NOTICE =
  'Unable to verify payment status right now. Tap Check Payment Status to try again.';
export const EXTERNAL_STATUS_LOOKUP_NOTICE =
  'Complete checkout in your browser, then check your orders to confirm status.';
export const EXTERNAL_REOPEN_ERROR_NOTICE =
  'Unable to reopen your device browser. You can check your payment status or go back.';
export const EXTERNAL_OPEN_ERROR_MESSAGE =
  'Unable to open your device browser. Please check your browser settings and try again.';

export type BNPLValidatedOrder = Partial<z.infer<typeof BNPLParamsSchema>>;

export type TrackedOrderStatusPayload = {
  id?: unknown;
  payment_status?: unknown;
  shipping_status?: unknown;
  inventory_confirmed?: unknown;
  total?: unknown;
};

export type ExternalOrderStatusOutcome =
  | { kind: 'cancelled' }
  | { kind: 'pending' }
  | { kind: 'confirmed'; resolvedValue?: number };

export function unwrapOrderPayload(
  body: unknown
): TrackedOrderStatusPayload | null {
  if (!body || typeof body !== 'object') {
    return null;
  }
  const candidate =
    'order' in body ? (body as { order?: unknown }).order : body;
  return candidate && typeof candidate === 'object'
    ? (candidate as TrackedOrderStatusPayload)
    : null;
}

export function buildExternalBrowserCheckoutUrl(bnplUrl: string): string {
  try {
    const url = new URL(bnplUrl);
    url.searchParams.set('attribution', 'native');
    return url.toString();
  } catch {
    return bnplUrl;
  }
}

export function buildExternalOrderStatusUrl({
  apiBaseUrl,
  customerEmail,
  merchantSlug,
  orderId,
  trackingToken,
}: {
  apiBaseUrl: string;
  customerEmail?: string;
  merchantSlug?: string;
  orderId: string;
  trackingToken?: string;
}): string | null {
  const normalizedBaseUrl = apiBaseUrl.replace(/\/+$/, '');
  const slug = merchantSlug?.trim() || 'ogabassey';
  const trimmedToken = trackingToken?.trim();
  const trimmedEmail = customerEmail?.trim();
  if (!trimmedToken && !trimmedEmail) {
    return null;
  }
  const query = new URLSearchParams({ merchant_slug: slug });
  if (trimmedToken) {
    query.set('token', trimmedToken);
  }
  if (trimmedEmail) {
    query.set('email', trimmedEmail);
  }
  return `${normalizedBaseUrl}/api/storefront/orders/${encodeURIComponent(orderId)}?${query.toString()}`;
}

export function resolveExternalOrderStatus({
  amount,
  body,
  orderId,
  orderTotal,
}: {
  amount?: string;
  body: unknown;
  orderId: string;
  orderTotal?: string;
}): ExternalOrderStatusOutcome {
  const order = unwrapOrderPayload(body);
  if (!order || order.id !== orderId) {
    return { kind: 'pending' };
  }

  const paymentStatus = String(order.payment_status ?? '')
    .trim()
    .toLowerCase();
  const shippingStatus = String(order.shipping_status ?? '')
    .trim()
    .toLowerCase();

  const isCancelled =
    shippingStatus === 'cancelled' ||
    shippingStatus === 'canceled' ||
    paymentStatus === 'cancelled' ||
    paymentStatus === 'canceled' ||
    paymentStatus === 'refunded';

  if (isCancelled) {
    return { kind: 'cancelled' };
  }

  const isConfirmed =
    (paymentStatus === 'paid' || paymentStatus === 'bnpl_approved') &&
    order.inventory_confirmed === true;

  if (!isConfirmed) {
    return { kind: 'pending' };
  }

  const orderNumericTotal = Number(order.total);
  const resolvedValue = orderTotal
    ? Number(orderTotal)
    : amount
      ? Number(amount)
      : Number.isFinite(orderNumericTotal)
        ? orderNumericTotal
        : undefined;

  return {
    kind: 'confirmed',
    ...(resolvedValue !== undefined &&
      Number.isFinite(resolvedValue) && { resolvedValue }),
  };
}

export function buildExternalBrowserStartedTelemetry({
  amount,
  gateway,
  orderId,
  orderTotal,
}: BNPLValidatedOrder & { orderId: string }) {
  const rawValue = orderTotal
    ? Number(orderTotal)
    : amount
      ? Number(amount)
      : undefined;
  return {
    orderId,
    paymentMethod: gateway || 'credit_direct',
    ...(rawValue !== undefined &&
      Number.isFinite(rawValue) && { value: rawValue }),
  };
}

export function buildExternalBrowserCompletedTelemetry({
  customerEmail,
  customerPhone,
  gateway,
  orderId,
  resolvedValue,
  shipping,
  subtotal,
  tax,
}: BNPLValidatedOrder & { orderId: string; resolvedValue?: number }) {
  return {
    ...(customerEmail && { customerEmail }),
    ...(customerPhone && { customerPhone }),
    orderId,
    paymentMethod: gateway || 'credit_direct',
    ...(shipping !== undefined && { shipping: Number(shipping) }),
    ...(subtotal !== undefined && { subtotal: Number(subtotal) }),
    ...(tax !== undefined && { tax: Number(tax) }),
    ...(resolvedValue !== undefined && { value: resolvedValue }),
  };
}

export function isEligibleExternalBrowserTrigger({
  bnplUrl,
  gateway,
  messageInput,
  orderId,
}: {
  bnplUrl: string;
  gateway?: string;
  messageInput?: { gateway?: string; orderId?: string };
  orderId?: string;
}): boolean {
  if (gateway !== 'credit_direct') return false;
  if (
    messageInput !== undefined &&
    (messageInput.gateway !== gateway ||
      !orderId ||
      messageInput.orderId !== orderId)
  ) {
    return false;
  }
  return Boolean(bnplUrl && /^https?:\/\//i.test(bnplUrl));
}

export function canOfferExternalBrowserFallback({
  bnplUrl,
  errorMessage,
  gateway,
  isValid,
}: {
  bnplUrl: string;
  errorMessage: string | null;
  gateway?: string;
  isValid: boolean;
}): boolean {
  return (
    isValid &&
    gateway === 'credit_direct' &&
    Boolean(bnplUrl) &&
    errorMessage !== BNPL_UNTRUSTED_POPUP_MESSAGE &&
    errorMessage !== BNPL_ORDER_CANCELLED_MESSAGE
  );
}
