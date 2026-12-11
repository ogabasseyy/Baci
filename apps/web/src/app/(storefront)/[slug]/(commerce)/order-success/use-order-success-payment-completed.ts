'use client';

import { useEffect } from 'react';
import { captureCheckoutPaymentCompleted } from '@/components/storefront/ogabassey/pages/checkout/capture-checkout-payment-completed';
import { isNativeBnplWebView } from '@/components/storefront/ogabassey/pages/checkout/is-native-bnpl-web-view';
import type { StorefrontOrderData } from './fetch-storefront-order';

const NON_STOREFRONT_ORDER_SOURCES = new Set([
  'admin',
  'instagram',
  'manual',
  'phone',
  'physical',
  'pos',
  'staff',
  'whatsapp',
]);

// CredPal and Klump use reference-verified capture in useBnplSettlementCapture
// when a provider reference + tracking token are present. If they land here
// without a reference (e.g. reopened checkout after delayed webhook settlement),
// the server-verified order row with inventory_confirmed === true still proves
// settlement.
const DEFERRED_REF_BNPL_TYPES = new Set(['credpal', 'klump']);

function isExcludedOrderSource(order: StorefrontOrderData): boolean {
  if (order.import_job_id || order.external_source) {
    return true;
  }
  const normalizedSource = order.source?.trim().toLowerCase();
  return Boolean(
    normalizedSource && NON_STOREFRONT_ORDER_SOURCES.has(normalizedSource)
  );
}

function isCancelledOrder(order: StorefrontOrderData): boolean {
  const shippingStatus = order.shipping_status?.trim().toLowerCase();
  return (
    shippingStatus === 'cancelled' ||
    shippingStatus === 'canceled' ||
    shippingStatus === 'refunded'
  );
}

interface UseOrderSuccessPaymentCompletedInput {
  checkoutType: string | null;
  hasBnplReferenceProof: boolean;
  order: StorefrontOrderData | null;
  orderId: string | null;
  referenceParam: string | null;
}

/**
 * Captures `payment_completed` on `/order-success` once the server order lookup
 * proves verified settlement (`payment_status === 'paid'` and
 * `inventory_confirmed === true`) for an active storefront order.
 *
 * Covers delayed confirmations (such as Credit Direct webhooks settling after
 * checkout) and reopened checkout flows (`fence.paidOrder` -> `/order-success`)
 * while deduplicating with inline checkout captures via
 * `captureCheckoutFunnelEventOnce`. Never emits for unpaid proforma invoices,
 * pending, failed, cancelled, refunded, manual/POS, or native WebView flows.
 */
export function useOrderSuccessPaymentCompleted({
  checkoutType,
  hasBnplReferenceProof,
  order,
  orderId,
  referenceParam,
}: UseOrderSuccessPaymentCompletedInput): void {
  const verifiedOrderId = order?.id ?? null;
  const paymentStatus = order?.payment_status;
  const inventoryConfirmed = order?.inventory_confirmed === true;
  const shippingStatus = order?.shipping_status;
  const paymentMethod = order?.payment_method;
  const orderNumber = order?.order_number;
  const currency = order?.currency;
  const total = order?.total;
  const source = order?.source;
  const externalSource = order?.external_source;
  const importJobId = order?.import_job_id;
  const itemCount = order?.items.reduce(
    (count, item) => count + (item.quantity || 0),
    0
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: primitives stand in for the order object so unrelated field refreshes do not re-trigger the effect.
  useEffect(() => {
    if (isNativeBnplWebView()) {
      return;
    }
    if (
      !orderId ||
      !order ||
      verifiedOrderId !== orderId ||
      paymentStatus !== 'paid' ||
      !inventoryConfirmed
    ) {
      return;
    }
    if (isCancelledOrder(order) || isExcludedOrderSource(order)) {
      return;
    }
    // Defer to useBnplSettlementCapture when it has the provider reference +
    // tracking token needed for explicit reference verification.
    if (
      checkoutType &&
      DEFERRED_REF_BNPL_TYPES.has(checkoutType) &&
      hasBnplReferenceProof
    ) {
      return;
    }

    const resolvedPaymentMethod =
      paymentMethod?.trim() ||
      (checkoutType && checkoutType !== 'standard' ? checkoutType : 'card');

    captureCheckoutPaymentCompleted({
      currency: currency?.trim() || 'NGN',
      itemCount,
      orderId: verifiedOrderId,
      orderNumber: orderNumber || undefined,
      paymentMethod: resolvedPaymentMethod,
      ...(referenceParam ? { reference: referenceParam } : {}),
      total: typeof total === 'number' && Number.isFinite(total) ? total : 0,
    });
  }, [
    checkoutType,
    currency,
    externalSource,
    hasBnplReferenceProof,
    importJobId,
    inventoryConfirmed,
    itemCount,
    orderId,
    orderNumber,
    paymentMethod,
    paymentStatus,
    referenceParam,
    shippingStatus,
    source,
    total,
    verifiedOrderId,
  ]);
}
