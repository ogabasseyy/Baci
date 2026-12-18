import type { ProformaInvoiceDueDays } from '@baci/shared/lib';
import { router } from 'expo-router';
import { z } from 'zod';
import { toMoneyRouteParam } from '@/components/bnpl-checkout/bnpl-params.schema';
import { initializeGatewayAndRoute } from '@/components/checkout/checkout-payment-initialize';
import {
  CHECKOUT_MERCHANT_DOMAIN,
  CHECKOUT_MERCHANT_SLUG,
  type PendingCryptoOrder,
} from '@/components/checkout/checkout-screen.constants';
import { initializeKlumpAndRoute } from '@/components/checkout/initialize-klump-and-route';
import type { PaymentMethodType } from '@/components/checkout/PaymentMethodSelector';
import { createStorefrontCustomerApiClient } from '@/lib/storefront-customer-api-client';
import { OrderError, type OrderResponse } from '@/services/orders';

const reusedVirtualAccountSchema = z.object({
  account_name: z.string(),
  account_number: z.string(),
  bank_name: z.string(),
});

const reusedOrderSchema = z.object({
  order: z.object({
    id: z.string(),
    order_number: z.string().nullish(),
    tracking_token: z.string().nullish(),
    total: z.coerce.number().optional(),
    currency: z.string().nullish(),
    payment_method: z.string().nullish(),
    payment_status: z.string().optional(),
    shipping_status: z.string().optional(),
    virtual_account: reusedVirtualAccountSchema.nullish(),
  }),
});

export interface SwitchSavedOxygenOrderPaymentParams {
  orderId: string;
  merchantId: string;
  userId: string;
  trackingToken?: string | null;
  customerEmail?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  orderNumber?: string | null;
  total: number;
  payableTotal: number;
  currency?: string | null;
  selectedPayment: PaymentMethodType;
  billingCompanyName?: string;
  invoiceDueDays?: ProformaInvoiceDueDays;
  setIsProcessing: (value: boolean) => void;
  setPendingCryptoOrder: (value: PendingCryptoOrder | null) => void;
  setShowCryptoSelection: (value: boolean) => void;
}

export async function switchSavedOxygenOrderPayment({
  orderId,
  merchantId,
  userId,
  trackingToken,
  customerEmail,
  customerName,
  customerPhone,
  orderNumber,
  total,
  payableTotal,
  currency,
  selectedPayment,
  billingCompanyName,
  invoiceDueDays,
  setIsProcessing,
  setPendingCryptoOrder,
  setShowCryptoSelection,
}: SwitchSavedOxygenOrderPaymentParams): Promise<void> {
  const resolvedToken = trackingToken?.trim();
  const resolvedEmail = customerEmail?.trim();
  if (!resolvedToken || !resolvedEmail) {
    throw new OrderError(
      'Open this order from your order history or contact support.',
      'VALIDATION_ERROR'
    );
  }

  const trimmedCompany =
    selectedPayment === 'invoice' ? billingCompanyName?.trim() : undefined;
  const apiClient = createStorefrontCustomerApiClient();
  const rawResponse = await apiClient.fetchJson({
    path: '/api/orders/reuse',
    method: 'POST',
    expectedUserId: userId,
    body: {
      order_id: orderId,
      merchant_id: merchantId,
      tracking_token: resolvedToken,
      customer_email: resolvedEmail,
      payment_method: selectedPayment,
      ...(selectedPayment === 'invoice'
        ? {
            ...(trimmedCompany ? { billing_company_name: trimmedCompany } : {}),
            ...(invoiceDueDays !== undefined
              ? { invoice_due_days: invoiceDueDays }
              : {}),
          }
        : {}),
    },
  });

  const { order: reusedOrder } = reusedOrderSchema.parse(rawResponse);
  const effectiveTrackingToken =
    reusedOrder.tracking_token?.trim() || resolvedToken;
  const effectiveOrderNumber =
    reusedOrder.order_number?.trim() ||
    orderNumber?.trim() ||
    orderId.slice(0, 8).toUpperCase();
  const effectiveTotal =
    typeof reusedOrder.total === 'number' && Number.isFinite(reusedOrder.total)
      ? reusedOrder.total
      : total;
  const effectiveCurrency = reusedOrder.currency?.trim() || currency || 'NGN';
  const resolvedName = customerName?.trim() || 'Customer';
  const resolvedPhone = customerPhone?.trim() || '';

  const orderResponse: OrderResponse = {
    order: {
      id: reusedOrder.id,
      order_number: effectiveOrderNumber,
      total: effectiveTotal,
      payment_status: reusedOrder.payment_status || 'unpaid',
      payment_method: reusedOrder.payment_method ?? selectedPayment,
      currency: effectiveCurrency,
      shipping_status: reusedOrder.shipping_status || 'pending',
      created_at: '',
      tracking_token: effectiveTrackingToken,
    },
    wallet: null,
    amountDueToGateway: payableTotal,
  };

  if (payableTotal <= 0) {
    setIsProcessing(false);
    router.replace({
      pathname: '/order-success',
      params: {
        orderId: reusedOrder.id,
        orderNumber: effectiveOrderNumber,
        paymentMethod: selectedPayment,
        ...(effectiveTrackingToken && {
          trackingToken: effectiveTrackingToken,
        }),
      },
    });
    return;
  }

  if (
    selectedPayment === 'paystack' ||
    selectedPayment === 'korapay' ||
    selectedPayment === 'bank_transfer'
  ) {
    await initializeGatewayAndRoute({
      customerEmail: resolvedEmail,
      customerName: resolvedName,
      customerPhone: resolvedPhone,
      orderId: reusedOrder.id,
      orderNumber: effectiveOrderNumber,
      orderResponse,
      selectedPayment,
      setIsProcessing,
      trackingToken: effectiveTrackingToken,
    });
    return;
  }

  if (selectedPayment === 'klump') {
    await initializeKlumpAndRoute({
      customerEmail: resolvedEmail,
      customerName: resolvedName,
      customerPhone: resolvedPhone,
      orderId: reusedOrder.id,
      payableAmount: payableTotal,
      setIsProcessing,
      trackingToken: effectiveTrackingToken,
    });
    return;
  }

  if (selectedPayment === 'credit_direct' || selectedPayment === 'credpal') {
    setIsProcessing(false);
    router.push({
      pathname: '/bnpl-checkout',
      params: {
        orderId: reusedOrder.id,
        gateway: selectedPayment,
        amount: toMoneyRouteParam(payableTotal),
        ...(Number.isFinite(effectiveTotal)
          ? { orderTotal: toMoneyRouteParam(effectiveTotal) }
          : {}),
        customerEmail: resolvedEmail,
        customerName: resolvedName,
        customerPhone: resolvedPhone,
        merchantSlug: CHECKOUT_MERCHANT_SLUG,
        ...(CHECKOUT_MERCHANT_DOMAIN && {
          merchantDomain: CHECKOUT_MERCHANT_DOMAIN,
        }),
        ...(effectiveTrackingToken && {
          trackingToken: effectiveTrackingToken,
        }),
      },
    });
    return;
  }

  if (selectedPayment === 'juicyway') {
    setPendingCryptoOrder({
      order: orderResponse.order,
      orderResponse,
      customerEmail: resolvedEmail,
      customerName: resolvedName,
      customerPhone: resolvedPhone,
      trackingToken: effectiveTrackingToken,
    });
    setIsProcessing(false);
    setShowCryptoSelection(true);
    return;
  }

  setIsProcessing(false);
  router.replace({
    pathname: '/order-success',
    params: {
      orderId: reusedOrder.id,
      orderNumber: effectiveOrderNumber,
      paymentMethod: selectedPayment,
      ...(effectiveTrackingToken && { trackingToken: effectiveTrackingToken }),
    },
  });
}
