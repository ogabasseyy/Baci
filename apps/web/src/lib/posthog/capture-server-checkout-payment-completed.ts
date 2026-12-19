import {
  buildCheckoutFunnelProperties,
  CHECKOUT_FUNNEL_EVENTS,
  extractPostHogDistinctIdFromAdTracking,
  getCheckoutPaymentIntent,
  isCancelledOrRefundedOrderState,
  isExcludedStorefrontOrderSource,
  isProformaInvoicePaymentMethod,
  isVerifiedSettlementPaymentStatus,
  normalizePostHogDistinctId,
} from '@baci/shared/contracts';
import { deterministicEventUuid } from '@/lib/posthog/deterministic-event-uuid';
import { captureServerEvent } from '@/lib/posthog/server';

export interface CaptureServerCheckoutPaymentCompletedInput {
  adTracking?: unknown;
  authUserId?: string | null;
  cancelledAt?: string | null;
  createdAt?: string | null;
  currency?: string | null;
  /** @deprecated Ignored for telemetry distinctId; kept only so callers fail safe. */
  customerId?: string | null;
  externalSource?: string | null;
  gateway?: string | null;
  importJobId?: string | null;
  itemCount?: number | null;
  merchantId: string | null | undefined;
  orderId: string | null | undefined;
  orderNumber?: string | null;
  paidAt?: unknown;
  paymentMethod?: string | null;
  paymentStatus: string | null | undefined;
  posthogDistinctId?: string | null;
  recordedByUserId?: string | null;
  reference?: string | null;
  shippingStatus?: string | null;
  source?: string | null;
  total: number | string | null | undefined;
  updatedAt?: string | null;
}

function readTrimmedString(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function resolvePaymentMethod(
  orderPaymentMethod: string | null | undefined,
  gateway: string | null | undefined
): string {
  const normalizedOrderMethod = readTrimmedString(orderPaymentMethod);
  const normalizedGateway = readTrimmedString(gateway);
  if (normalizedOrderMethod && normalizedOrderMethod.toLowerCase() !== 'card') {
    return normalizedOrderMethod;
  }
  if (normalizedGateway) {
    return normalizedGateway;
  }
  return normalizedOrderMethod || 'card';
}

function resolveEventTimestamp(...candidates: unknown[]): Date | undefined {
  for (const candidate of candidates) {
    if (candidate instanceof Date) {
      if (!Number.isNaN(candidate.getTime())) {
        return candidate;
      }
      continue;
    }
    if (typeof candidate === 'string' && candidate.trim()) {
      const parsed = new Date(candidate.trim());
      if (!Number.isNaN(parsed.getTime())) {
        return parsed;
      }
    }
  }
  return undefined;
}

export function isEligibleServerPaymentCompletedOrder(
  input: Pick<
    CaptureServerCheckoutPaymentCompletedInput,
    | 'cancelledAt'
    | 'externalSource'
    | 'gateway'
    | 'importJobId'
    | 'merchantId'
    | 'orderId'
    | 'paymentMethod'
    | 'paymentStatus'
    | 'recordedByUserId'
    | 'shippingStatus'
    | 'source'
  >
): boolean {
  if (
    !readTrimmedString(input.orderId) ||
    !readTrimmedString(input.merchantId)
  ) {
    return false;
  }
  if (!isVerifiedSettlementPaymentStatus(input.paymentStatus)) {
    return false;
  }
  if (
    isCancelledOrRefundedOrderState({
      cancelledAt: input.cancelledAt,
      paymentStatus: input.paymentStatus,
      shippingStatus: input.shippingStatus,
    })
  ) {
    return false;
  }
  if (
    isExcludedStorefrontOrderSource({
      externalSource: input.externalSource,
      importJobId: input.importJobId,
      recordedByUserId: input.recordedByUserId,
      source: input.source,
    })
  ) {
    return false;
  }
  if (isProformaInvoicePaymentMethod(input.paymentMethod)) {
    return false;
  }
  const resolvedPaymentMethod = resolvePaymentMethod(
    input.paymentMethod,
    input.gateway
  );
  if (getCheckoutPaymentIntent(resolvedPaymentMethod) === 'proforma_invoice') {
    return false;
  }
  return true;
}

/**
 * Emits canonical `payment_completed` on verified server settlement (`paid` or
 * Credit Direct `bnpl_approved`) with deterministic PostHog dedupe (`uuid` +
 * persisted `timestamp` + `$insert_id`). Strictly fail-open so telemetry never
 * breaks or delays payment finalization or webhooks.
 */
export async function captureServerCheckoutPaymentCompleted(
  input: CaptureServerCheckoutPaymentCompletedInput
): Promise<boolean> {
  try {
    if (!isEligibleServerPaymentCompletedOrder(input)) {
      return false;
    }

    const orderId = readTrimmedString(input.orderId);
    const merchantId = readTrimmedString(input.merchantId);
    if (!orderId || !merchantId) {
      return false;
    }

    const paymentMethod = resolvePaymentMethod(
      input.paymentMethod,
      input.gateway
    );
    const normalizedSource = readTrimmedString(input.source)?.toLowerCase();
    const isMobileApp = normalizedSource === 'mobile_app';
    const numericTotal = Number(input.total);
    const total =
      Number.isFinite(numericTotal) && numericTotal >= 0
        ? numericTotal
        : undefined;
    const currency = readTrimmedString(input.currency)?.toUpperCase() || 'NGN';
    const itemCount =
      typeof input.itemCount === 'number' &&
      Number.isFinite(input.itemCount) &&
      input.itemCount > 0
        ? Math.floor(input.itemCount)
        : undefined;
    const reference = readTrimmedString(input.reference);
    const orderNumber = readTrimmedString(input.orderNumber);
    // Preserve the shopper's originating checkout distinct_id (anonymous browser
    // or mobile distinct ID / identified auth.users.id), falling back to
    // authenticated authUserId or deterministic `order:<orderId>` — NEVER `customers.id`.
    const distinctId =
      normalizePostHogDistinctId(input.posthogDistinctId) ??
      extractPostHogDistinctIdFromAdTracking(input.adTracking) ??
      normalizePostHogDistinctId(input.authUserId) ??
      `order:${orderId}`;
    const insertId = `${CHECKOUT_FUNNEL_EVENTS.paymentCompleted}:${orderId}`;
    const uuid = deterministicEventUuid(insertId);
    const timestamp = resolveEventTimestamp(
      input.paidAt,
      input.updatedAt,
      input.createdAt
    );

    const properties = {
      ...buildCheckoutFunnelProperties({
        channel: isMobileApp ? 'mobile_app' : 'web',
        currency,
        itemCount,
        orderId,
        orderNumber,
        paymentIntent: getCheckoutPaymentIntent(paymentMethod),
        paymentMethod,
        // Verified bnpl_approved and paid both represent verified settlement
        // in the PostHog checkout funnel contract (`payment_status=paid`).
        paymentStatus: 'paid',
        reference,
        source: isMobileApp ? 'mobile_app' : 'web_checkout',
        total,
        value: total,
      }),
      $insert_id: insertId,
      app_surface: isMobileApp ? 'mobile-storefront' : 'web',
      capture_source: 'server',
      // Keep the legacy normalized status and expose which verified state triggered it.
      verified_payment_status: input.paymentStatus?.trim().toLowerCase(),
      merchant_id: merchantId,
    };

    return await captureServerEvent(
      CHECKOUT_FUNNEL_EVENTS.paymentCompleted,
      properties,
      distinctId,
      uuid,
      timestamp
    );
  } catch {
    return false;
  }
}
