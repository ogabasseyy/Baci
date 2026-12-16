import {
  isCancelledOrRefundedOrderState,
  isExcludedStorefrontOrderSource,
  isProformaInvoicePaymentMethod,
  isVerifiedSettlementPaymentStatus,
} from '@baci/shared/contracts';
import { captureCheckoutPaymentCompleted } from '@/components/storefront/ogabassey/pages/checkout/capture-checkout-payment-completed';
import { fetchWithCsrf } from '@/lib/api-client';

interface VerifyLegacyCheckoutSuccessInput {
  email?: string | null;
  fallbackCurrency?: string | null;
  fallbackTotal?: number;
  merchantSlug?: string | null;
  orderId?: string | null;
  orderNumber?: string | null;
  reference?: string | null;
  signal?: AbortSignal;
  trackingToken?: string | null;
}

function normalizeCurrency(
  value: unknown,
  fallback?: string | null
): string | undefined {
  const raw =
    typeof value === 'string' && value.trim()
      ? value
      : typeof fallback === 'string' && fallback.trim()
        ? fallback
        : '';
  return raw ? raw.trim().toUpperCase() : undefined;
}

export async function verifyAndCaptureLegacyCheckoutSuccess({
  email,
  fallbackCurrency,
  fallbackTotal,
  merchantSlug,
  orderId,
  orderNumber,
  reference,
  signal,
  trackingToken,
}: VerifyLegacyCheckoutSuccessInput): Promise<boolean> {
  const trimmedReference = reference?.trim();
  if (trimmedReference) {
    try {
      const response = await fetchWithCsrf('/api/payments/verify', {
        body: JSON.stringify({
          reference: trimmedReference,
          ...(merchantSlug ? { merchantSlug } : {}),
        }),
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
        signal,
      });
      if (!response.ok) {
        return false;
      }
      const data = (await response.json()) as {
        currency?: unknown;
        finalizationOutcome?: unknown;
        orderId?: unknown;
        orderNumber?: unknown;
        orderTotal?: unknown;
        paymentMethod?: unknown;
        status?: unknown;
        success?: unknown;
      };
      if (
        data.success !== true ||
        data.status !== 'success' ||
        data.finalizationOutcome !== 'completed'
      ) {
        return false;
      }
      const verifiedOrderId =
        typeof data.orderId === 'string' ? data.orderId.trim() : '';
      if (!verifiedOrderId || (orderId && verifiedOrderId !== orderId)) {
        return false;
      }
      const paymentMethod =
        typeof data.paymentMethod === 'string' && data.paymentMethod.trim()
          ? data.paymentMethod.trim()
          : 'paystack';
      if (isProformaInvoicePaymentMethod(paymentMethod)) {
        return false;
      }
      const parsedTotal = Number(data.orderTotal);
      const total = Number.isFinite(parsedTotal) ? parsedTotal : fallbackTotal;
      captureCheckoutPaymentCompleted({
        currency: normalizeCurrency(data.currency, fallbackCurrency),
        orderId: verifiedOrderId,
        orderNumber:
          (typeof data.orderNumber === 'string' && data.orderNumber.trim()) ||
          orderNumber ||
          undefined,
        paymentMethod,
        reference: trimmedReference,
        ...(typeof total === 'number' && Number.isFinite(total)
          ? { total }
          : {}),
      });
      return true;
    } catch {
      return false;
    }
  }

  const trimmedOrderId = orderId?.trim();
  const trimmedSlug = merchantSlug?.trim();
  const trimmedToken = trackingToken?.trim();
  const trimmedEmail = email?.trim();
  if (!trimmedOrderId || !trimmedSlug || (!trimmedToken && !trimmedEmail)) {
    return false;
  }

  try {
    const params = new URLSearchParams({ merchant_slug: trimmedSlug });
    if (trimmedToken) {
      params.set('token', trimmedToken);
    } else if (trimmedEmail) {
      params.set('order_id', trimmedOrderId);
      params.set('email', trimmedEmail);
    }
    const response = await fetch(
      `/api/storefront/orders/track-order?${params.toString()}`,
      { signal }
    );
    if (!response.ok) {
      return false;
    }
    const body = (await response.json()) as {
      order?: {
        currency?: unknown;
        external_source?: unknown;
        id?: unknown;
        import_job_id?: unknown;
        inventory_confirmed?: unknown;
        order_number?: unknown;
        payment_method?: unknown;
        payment_status?: unknown;
        shipping_status?: unknown;
        source?: unknown;
        status?: unknown;
        total?: unknown;
      };
    };
    const trackedOrder = body.order;
    if (!trackedOrder || trackedOrder.id !== trimmedOrderId) {
      return false;
    }
    if (
      !isVerifiedSettlementPaymentStatus(trackedOrder.payment_status) ||
      trackedOrder.inventory_confirmed !== true ||
      isCancelledOrRefundedOrderState({
        paymentStatus: trackedOrder.payment_status,
        shippingStatus: trackedOrder.shipping_status ?? trackedOrder.status,
      }) ||
      isProformaInvoicePaymentMethod(trackedOrder.payment_method) ||
      isExcludedStorefrontOrderSource({
        externalSource: trackedOrder.external_source,
        importJobId: trackedOrder.import_job_id,
        source: trackedOrder.source,
      })
    ) {
      return false;
    }

    const parsedTotal = Number(trackedOrder.total);
    const total = Number.isFinite(parsedTotal) ? parsedTotal : fallbackTotal;
    const paymentMethod =
      typeof trackedOrder.payment_method === 'string' &&
      trackedOrder.payment_method.trim()
        ? trackedOrder.payment_method.trim()
        : 'card';
    captureCheckoutPaymentCompleted({
      currency: normalizeCurrency(trackedOrder.currency, fallbackCurrency),
      orderId: trimmedOrderId,
      orderNumber:
        (typeof trackedOrder.order_number === 'string' &&
          trackedOrder.order_number.trim()) ||
        orderNumber ||
        undefined,
      paymentMethod,
      ...(typeof total === 'number' && Number.isFinite(total) ? { total } : {}),
    });
    return true;
  } catch {
    return false;
  }
}
