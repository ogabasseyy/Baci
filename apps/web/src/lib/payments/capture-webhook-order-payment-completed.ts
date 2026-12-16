import { captureServerCheckoutPaymentCompleted } from '@/lib/posthog/capture-server-checkout-payment-completed';

interface OrderIdentityFields {
  ad_tracking?: unknown;
  cancelled_at?: string | null;
  created_at?: string | null;
  currency?: string | null;
  customer_id?: string | null;
  external_source?: string | null;
  id: string;
  import_job_id?: string | null;
  merchant_id?: string | null;
  order_number?: string | null;
  payment_method?: string | null;
  payment_status?: string | null;
  recorded_by_user_id?: string | null;
  shipping_status?: string | null;
  source?: string | null;
  total?: number | string | null;
  updated_at?: string | null;
}

function sumOrderItemQuantity(
  items: ReadonlyArray<{ quantity?: unknown }> | null | undefined
): number | undefined {
  if (!Array.isArray(items) || items.length === 0) {
    return undefined;
  }
  const total = items.reduce(
    (count, item) => count + (Number(item?.quantity) || 0),
    0
  );
  return total > 0 ? total : undefined;
}

function asIsoString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

export function captureCreditDirectWebhookPaymentCompleted({
  cancelledAt,
  order,
  paidAt,
  paymentStatus,
  reference,
  shippingStatus,
}: {
  cancelledAt?: string | null;
  order: OrderIdentityFields & { merchant_id: string };
  paidAt?: string | null;
  paymentStatus: string;
  reference: string;
  shippingStatus?: string | null;
}): Promise<boolean> {
  return captureServerCheckoutPaymentCompleted({
    adTracking: order.ad_tracking,
    cancelledAt: cancelledAt !== undefined ? cancelledAt : order.cancelled_at,
    createdAt: order.created_at,
    currency: order.currency ?? 'NGN',
    externalSource: order.external_source,
    gateway: 'credit_direct',
    importJobId: order.import_job_id,
    merchantId: order.merchant_id,
    orderId: order.id,
    orderNumber: order.order_number,
    paidAt,
    paymentMethod: order.payment_method ?? 'credit_direct',
    paymentStatus,
    recordedByUserId: order.recorded_by_user_id,
    reference,
    shippingStatus: shippingStatus ?? order.shipping_status,
    source: order.source,
    total: order.total,
    updatedAt: order.updated_at,
  });
}

export function captureKlumpWebhookPaymentCompleted({
  fallbackCurrency,
  fallbackMerchantId,
  order,
  reference,
}: {
  fallbackCurrency?: string | null;
  fallbackMerchantId: string;
  order: OrderIdentityFields;
  reference: string;
}): Promise<boolean> {
  return captureServerCheckoutPaymentCompleted({
    adTracking: order.ad_tracking,
    cancelledAt: order.cancelled_at,
    createdAt: order.created_at,
    currency: order.currency ?? fallbackCurrency ?? 'NGN',
    externalSource: order.external_source,
    gateway: 'klump',
    importJobId: order.import_job_id,
    merchantId: order.merchant_id ?? fallbackMerchantId,
    orderId: order.id,
    orderNumber: order.order_number,
    paidAt: order.updated_at,
    paymentMethod: order.payment_method ?? 'klump',
    paymentStatus: order.payment_status ?? 'paid',
    recordedByUserId: order.recorded_by_user_id,
    reference,
    shippingStatus: order.shipping_status,
    source: order.source,
    total: order.total,
    updatedAt: order.updated_at,
  });
}

export function captureJuicywayWebhookPaymentCompleted({
  order,
  paidAt,
  reference,
}: {
  order: OrderIdentityFields & {
    merchant_id: string;
    order_items?: ReadonlyArray<{ quantity?: number | null }> | null;
  };
  paidAt?: string | null;
  reference: string;
}): Promise<boolean> {
  return captureServerCheckoutPaymentCompleted({
    adTracking: order.ad_tracking,
    cancelledAt: order.cancelled_at,
    createdAt: order.created_at,
    currency: order.currency,
    externalSource: order.external_source,
    gateway: 'juicyway',
    importJobId: order.import_job_id,
    itemCount: sumOrderItemQuantity(order.order_items),
    merchantId: order.merchant_id,
    orderId: order.id,
    orderNumber: order.order_number,
    paidAt: paidAt ?? order.updated_at,
    paymentMethod: order.payment_method ?? 'juicyway',
    paymentStatus: order.payment_status,
    recordedByUserId: order.recorded_by_user_id,
    reference,
    shippingStatus: order.shipping_status,
    source: order.source,
    total: order.total,
    updatedAt: order.updated_at,
  });
}

export function captureChatOrderPaymentCompleted({
  chatOrder,
  gateway,
  gatewayPaidAt,
  newOrderId,
  orderNumber,
  reference,
  total,
}: {
  chatOrder: {
    created_at?: string | null;
    customer_id?: string | null;
    items?: unknown;
    merchant_id: string;
  };
  gateway: string;
  gatewayPaidAt?: unknown;
  newOrderId: string;
  orderNumber: string;
  reference: string;
  total: number;
}): Promise<boolean> {
  const items = Array.isArray(chatOrder.items)
    ? (chatOrder.items as ReadonlyArray<{ quantity?: unknown }>)
    : undefined;
  return captureServerCheckoutPaymentCompleted({
    createdAt: chatOrder.created_at,
    currency: 'NGN',
    gateway,
    itemCount: sumOrderItemQuantity(items),
    merchantId: chatOrder.merchant_id,
    orderId: newOrderId,
    orderNumber,
    paidAt: gatewayPaidAt,
    paymentMethod: gateway,
    paymentStatus: 'paid',
    reference,
    source: 'chat',
    total,
  });
}

export function captureSyncOrderPaymentCompleted({
  adTracking,
  authUserId,
  currency,
  items,
  merchantId,
  order,
  orderNumber,
  paymentMethod,
  shippingStatus,
  source,
  total,
}: {
  adTracking?: unknown;
  authUserId?: string | null;
  currency?: string | null;
  items?: ReadonlyArray<{ quantity?: unknown }> | null;
  merchantId?: string | null;
  order: {
    ad_tracking?: unknown;
    cancelled_at?: unknown;
    created_at?: unknown;
    id: string;
    merchant_id?: string | null;
    order_number?: string | null;
    shipping_status?: unknown;
    total?: number | string | null;
    updated_at?: unknown;
  };
  orderNumber?: string | null;
  paymentMethod: string;
  shippingStatus?: string | null;
  source?: string | null;
  total?: number | string | null;
}): Promise<boolean> {
  const createdAt = asIsoString(order.created_at);
  const updatedAt = asIsoString(order.updated_at);
  return captureServerCheckoutPaymentCompleted({
    adTracking: adTracking ?? order.ad_tracking,
    authUserId: authUserId ?? null,
    cancelledAt: asIsoString(order.cancelled_at),
    createdAt,
    currency: currency ?? 'NGN',
    gateway: paymentMethod,
    itemCount: sumOrderItemQuantity(items),
    merchantId: order.merchant_id ?? merchantId,
    orderId: order.id,
    orderNumber: orderNumber ?? order.order_number,
    paidAt: updatedAt ?? createdAt,
    paymentMethod,
    paymentStatus: 'paid',
    shippingStatus: asIsoString(order.shipping_status) ?? shippingStatus,
    source,
    total: total ?? order.total,
    updatedAt,
  });
}
