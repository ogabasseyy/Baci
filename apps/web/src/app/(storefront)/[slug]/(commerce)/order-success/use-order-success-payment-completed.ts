'use client';

import { useEffect } from 'react';
import { captureCheckoutPaymentCompleted } from '@/components/storefront/ogabassey/pages/checkout/capture-checkout-payment-completed';
import { isNativeOwnedBnplAttribution } from '@/components/storefront/ogabassey/pages/checkout/is-native-owned-bnpl-attribution';
import {
  fetchStorefrontOrderData,
  type StorefrontOrderData,
} from './fetch-storefront-order';

const PROOF_REFRESH_INTERVAL_MS = 5000;
const PROOF_REFRESH_MAX_ATTEMPTS = 12;
const PROOF_REFRESH_LOOKUP_TIMEOUT_MS = 10000;

// Persisted manual sales channels and legacy merchant-entered source aliases.
const NON_STOREFRONT_ORDER_SOURCES = new Set([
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

interface InventoryProofLookup {
  lookupEmail: string | null;
  merchantSlug: string | undefined;
  orderToken: string | null;
}

interface UseOrderSuccessPaymentCompletedInput {
  checkoutType: string | null;
  hasBnplReferenceProof: boolean;
  lookup?: InventoryProofLookup;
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
  lookup,
  order,
  orderId,
  referenceParam,
}: UseOrderSuccessPaymentCompletedInput): void {
  const { lookupEmail, merchantSlug, orderToken } = lookup ?? {};
  const mayRefresh = lookup !== undefined;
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
    if (
      isNativeOwnedBnplAttribution(orderId) ||
      !orderId ||
      !order ||
      verifiedOrderId !== orderId ||
      paymentStatus !== 'paid' ||
      isCancelledOrder(order) ||
      isExcludedOrderSource(order)
    ) {
      return;
    }
    // The existing reference-verified BNPL lane owns proof retries here.
    if (
      checkoutType &&
      DEFERRED_REF_BNPL_TYPES.has(checkoutType) &&
      hasBnplReferenceProof
    ) {
      return;
    }
    if (inventoryConfirmed) {
      captureForConfirmedOrder(order, checkoutType, referenceParam);
      return;
    }
    if (mayRefresh) {
      return refreshInventoryProof(
        orderId,
        {
          lookupEmail: lookupEmail ?? null,
          merchantSlug,
          orderToken: orderToken ?? null,
        },
        (confirmed) =>
          captureForConfirmedOrder(confirmed, checkoutType, referenceParam)
      );
    }
  }, [
    checkoutType,
    currency,
    externalSource,
    hasBnplReferenceProof,
    importJobId,
    inventoryConfirmed,
    itemCount,
    lookupEmail,
    mayRefresh,
    merchantSlug,
    orderId,
    orderNumber,
    orderToken,
    paymentMethod,
    paymentStatus,
    referenceParam,
    shippingStatus,
    source,
    total,
    verifiedOrderId,
  ]);
}

function captureForConfirmedOrder(
  order: StorefrontOrderData,
  checkoutType: string | null,
  reference: string | null
): void {
  captureCheckoutPaymentCompleted({
    currency: order.currency?.trim() || 'NGN',
    itemCount: order.items.reduce(
      (count, item) => count + (item.quantity || 0),
      0
    ),
    orderId: order.id,
    orderNumber: order.order_number || undefined,
    paymentMethod:
      order.payment_method?.trim() ||
      (checkoutType && checkoutType !== 'standard' ? checkoutType : 'card'),
    ...(reference ? { reference } : {}),
    total: Number.isFinite(order.total) ? order.total : 0,
  });
}

/** Refresh just the analytics proof without overwriting page order state. */
function refreshInventoryProof(
  orderId: string,
  lookup: InventoryProofLookup,
  onConfirmed: (order: StorefrontOrderData) => void
): () => void {
  let attempts = 0;
  let cancelled = false;
  let controller: AbortController | undefined;
  let requestTimeout: ReturnType<typeof setTimeout> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;

  function schedule() {
    retryTimer = setTimeout(() => void refresh(), PROOF_REFRESH_INTERVAL_MS);
  }

  async function refresh() {
    attempts += 1;
    const active = new AbortController();
    controller = active;
    requestTimeout = setTimeout(
      () => active.abort(),
      PROOF_REFRESH_LOOKUP_TIMEOUT_MS
    );
    const order = await fetchStorefrontOrderData(
      orderId,
      lookup.merchantSlug,
      lookup.orderToken,
      lookup.lookupEmail,
      active.signal
    ).catch(() => null);
    clearTimeout(requestTimeout);
    controller = undefined;
    if (cancelled) return;

    if (order?.id === orderId) {
      if (
        isCancelledOrder(order) ||
        isExcludedOrderSource(order) ||
        order.payment_status === 'refunded'
      )
        return;
      if (
        order.payment_status === 'paid' &&
        order.inventory_confirmed === true
      ) {
        onConfirmed(order);
        return;
      }
    }
    if (attempts < PROOF_REFRESH_MAX_ATTEMPTS) schedule();
  }

  schedule();
  return () => {
    cancelled = true;
    controller?.abort();
    clearTimeout(retryTimer);
    clearTimeout(requestTimeout);
  };
}
