'use client';

import { useRouter } from 'next/navigation';
import { stashPrivateParamsForNavigation } from '@/lib/privacy/private-url-param-handoff';
import { asRoute } from '@/lib/routes';
import { captureCheckoutPaymentCompleted } from '../capture-checkout-payment-completed';
import { clearCheckoutIdempotencyKey } from '../checkout-idempotency';
import type { WalletFundedOrderPaidPayload } from './use-wallet-funded-bank-transfer';

/**
 * Completes a server-confirmed wallet-funded order. The cart clear remains
 * delayed to preserve the existing transition behavior while the success route
 * reads the completed order independently of cart state.
 */
export function useWalletFundedOrderCompletion({
  clearCart,
  clearCartForOrder,
  clearCheckoutSession,
  clearPendingCheckoutOrder,
  getHref,
  merchantSlug,
  paymentMethod,
}: {
  clearCart: () => void;
  clearCartForOrder?: (orderId: string) => void;
  clearCheckoutSession: () => void;
  clearPendingCheckoutOrder: () => void;
  getHref: (path: string) => string;
  merchantSlug: string | undefined;
  paymentMethod: string;
}) {
  const router = useRouter();

  return ({
    checkoutFingerprint,
    currency,
    intentId,
    orderId,
    orderNumber,
    total,
    trackingToken,
  }: WalletFundedOrderPaidPayload) => {
    captureCheckoutPaymentCompleted({
      currency,
      orderId,
      ...(orderNumber ? { orderNumber } : {}),
      paymentMethod,
      reference: intentId,
      total,
    });
    clearPendingCheckoutOrder();
    void clearCheckoutIdempotencyKey(checkoutFingerprint);
    clearCheckoutSession();
    const successQuery = new URLSearchParams({ orderId, wallet: 'true' });
    if (trackingToken) {
      successQuery.set('trackingToken', trackingToken);
    }
    router.push(
      asRoute(
        stashPrivateParamsForNavigation(
          getHref(`/order-success?${successQuery.toString()}`),
          merchantSlug
        )
      )
    );
    setTimeout(() => {
      if (clearCartForOrder) {
        clearCartForOrder(orderId);
      } else {
        clearCart();
      }
    }, 500);
  };
}
