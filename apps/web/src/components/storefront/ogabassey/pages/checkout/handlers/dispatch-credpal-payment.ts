import { toast } from '@/hooks/use-toast';
import { clearCheckoutIdempotencyKey } from '../checkout-idempotency';
import { loadCheckoutModule } from '../hooks/load-checkout-module';
import type { CheckoutPaymentDispatchContext } from './checkout-payment-dispatch-context';
import { runDeferredAnalytics } from './run-deferred-analytics';

/** Launches the CredPal widget without blocking on optional post-payment analytics chunks. */
export async function dispatchCredpalPayment(
  context: CheckoutPaymentDispatchContext,
  releaseLock: () => void
): Promise<void> {
  const {
    order,
    total,
    paymentAmount,
    createdOrderNumber,
    orderChargeCurrency,
    firstName,
    lastName,
    customerEmail,
    customerPhone,
    checkoutFingerprint,
    cart,
    capturePaymentStarted,
    hasPaymentStarted,
    clearPendingCheckoutOrder,
    clearCheckoutSession,
    clearCart,
    navigate,
  } = context;
  const customerName = `${firstName} ${lastName}`.trim();
  const { openCheckoutCredpal } = await loadCheckoutModule(
    () => import('./open-checkout-credpal')
  );
  await openCheckoutCredpal({
    key: undefined,
    amount: paymentAmount,
    product: cart.map((item) => item.name).join(', '),
    customerEmail,
    customerName,
    customerPhone,
    order,
    checkoutFingerprint,
    onPaymentStarted: () => capturePaymentStarted(),
    paymentStarted: hasPaymentStarted,
    onPaymentCompleted: (reference) => {
      void runDeferredAnalytics(async () => {
        const { captureCheckoutPaymentCompleted } = await import(
          '../capture-checkout-payment-completed'
        );
        captureCheckoutPaymentCompleted({
          currency: orderChargeCurrency,
          orderId: order.id,
          orderNumber: createdOrderNumber,
          paymentMethod: 'credpal',
          reference,
          total: order.total ?? paymentAmount,
        });
      }, 'checkout completion');
    },
    onPaymentFailed: () => {
      void runDeferredAnalytics(async () => {
        const { captureCheckoutPaymentFailed } = await import(
          '../capture-checkout-payment-failed'
        );
        captureCheckoutPaymentFailed({
          currency: orderChargeCurrency,
          orderId: order.id,
          orderNumber: createdOrderNumber,
          paymentMethod: 'credpal',
          reason: 'credpal_error',
          total: order.total ?? total,
        });
      }, 'checkout failure');
    },
    clearPendingCheckoutOrder,
    clearCheckoutIdempotencyKey,
    clearCheckoutSession,
    clearCart,
    navigate: (path) => navigate(path),
    onUnavailable: () => {
      toast({
        title: 'CredPal Unavailable',
        description:
          'CredPal payment is not available at this time. Please select a different payment method.',
        variant: 'destructive',
      });
      releaseLock();
    },
    onError: (error) => {
      console.error('CredPal error:', error);
      toast({
        title: 'CredPal Failed',
        description:
          error.message || 'CredPal checkout failed. Please try again.',
        variant: 'destructive',
      });
      releaseLock();
    },
    releaseSubmitLock: releaseLock,
  });
}
