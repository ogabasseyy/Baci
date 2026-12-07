// Keep Oxygen snapshot eager so retries without freshOrder do not drop cart cleanup;
// reuse checkout-idempotency already statically imported by submitPreparedCheckout.
import { captureOxygenCheckoutSnapshot } from '@/components/payments/oxygen/oxygen-checkout-snapshot';
import { toast } from '@/hooks/use-toast';
import { clearCheckoutIdempotencyKey } from '../checkout-idempotency';
import { loadCheckoutModule } from '../hooks/load-checkout-module';
import type { CheckoutPaymentDispatchContext } from './checkout-payment-dispatch-context';
import { runDeferredAnalytics } from './run-deferred-analytics';

export async function dispatchCheckoutPayment(
  context: CheckoutPaymentDispatchContext
): Promise<void> {
  const {
    merchant,
    order,
    paymentMethod: requestedPaymentMethod,
    total,
    paymentAmount,
    createdOrderNumber,
    orderChargeCurrency,
    firstName,
    lastName,
    customerEmail,
    customerPhone,
    billingAddress,
    checkoutFingerprint,
    checkoutCart,
    cart,
    orderItems,
    setIsProcessing,
    isOrderInFlightRef,
    setPendingCryptoOrder,
    setShowCryptoSelector,
    setCryptoPaymentData,
    capturePaymentStarted,
    hasPaymentStarted,
    setInitializedReference,
    clearPendingCheckoutOrder,
    clearCheckoutSession,
    clearCart,
    navigate,
    redirect,
    payForMeDetails,
  } = context;
  const customerName = `${firstName} ${lastName}`.trim();
  const releaseLock = () => {
    setIsProcessing(false);
    isOrderInFlightRef.current = false;
  };
  const paymentMethod =
    order.payment_method === 'bank_card_offer'
      ? 'paystack'
      : requestedPaymentMethod;
  if (paymentMethod === 'oxygen') {
    if (
      context.freshOrder === true &&
      !orderItems.some((item) => item.cart_line_id)
    ) {
      captureOxygenCheckoutSnapshot(order.id, merchant.id, checkoutCart);
    }
    const { oxygenLocalAttempt } = await loadCheckoutModule(
      () => import('../oxygen-local-attempt')
    );
    const query = new URLSearchParams({ oxygenOrderId: order.id });
    const attempt = oxygenLocalAttempt(
      new URLSearchParams(window.location.search)
    );
    if (attempt) {
      query.set('oxygenTestAttempt', attempt.attempt);
      if (attempt.source) query.set('oxygenDraftSource', attempt.source);
    }
    navigate(`/checkout?${query.toString()}`);
    releaseLock();
    return;
  }
  if (paymentMethod === 'bank_transfer') {
    const { startCheckoutBankTransfer } = await loadCheckoutModule(
      () => import('./start-checkout-bank-transfer')
    );
    return startCheckoutBankTransfer(context);
  }
  if (paymentMethod === 'uba_redvault') {
    const { startCheckoutRedvault } = await loadCheckoutModule(
      () => import('./start-checkout-redvault')
    );
    return startCheckoutRedvault(context);
  }
  if (
    paymentMethod === 'paystack' ||
    paymentMethod === 'korapay' ||
    paymentMethod === 'juicyway' ||
    paymentMethod === 'klump'
  ) {
    // For Juicyway crypto payments, show the selector first
    if (paymentMethod === 'juicyway') {
      setPendingCryptoOrder({
        orderId: order.id,
        trackingToken: order.tracking_token,
        amount: paymentAmount,
        // Canonical row total first (same rule as order_created).
        total: order.total ?? total,
        orderCurrency: orderChargeCurrency,
        customerEmail,
        customerName,
        customerPhone,
        billingAddress,
        items: checkoutCart.map((item) => ({
          name: item.name,
          type: 'physical' as const,
        })),
      });
      setShowCryptoSelector(true);
      releaseLock();
      return;
    }

    // Provider initialization stays in its handler; screen callbacks own
    // redirect and crypto UI effects.
    const { initializeCheckoutGateway } = await loadCheckoutModule(
      () => import('./initialize-checkout-gateway')
    );
    const paymentResult = await initializeCheckoutGateway({
      merchantId: merchant.id,
      order,
      currency: orderChargeCurrency,
      customerEmail,
      customerName,
      customerPhone,
      gateway: paymentMethod,
      billingAddress,
    });

    if (paymentResult.success && paymentResult.crypto_payment) {
      // Juicyway crypto payment - show wallet address modal
      setInitializedReference(paymentResult.reference);
      capturePaymentStarted(paymentResult.reference);
      setCryptoPaymentData({
        address: paymentResult.crypto_payment.address,
        chain: paymentResult.crypto_payment.chain,
        currency: paymentResult.crypto_payment.currency,
        amount: paymentResult.crypto_payment.amount / 100, // Convert from minor units
        confirmation_time: paymentResult.crypto_payment.confirmation_time,
        orderId: order.id,
        trackingToken: order.tracking_token,
        reference: paymentResult.reference,
        sessionId: paymentResult.session_id || '',
        paymentId: paymentResult.crypto_payment.payment_id || '', // Payment ID for verification
      });
      releaseLock();
      return;
    } else if (paymentResult.success && paymentResult.authorization_url) {
      if (order.payment_method === 'bank_card_offer') {
        const { bankOfferCheckoutReferenceStorage } = await loadCheckoutModule(
          () => import('../bank-offer-checkout-reference-storage')
        );
        bankOfferCheckoutReferenceStorage.write(
          merchant.id,
          order.id,
          paymentResult.reference
        );
      }
      // NOTE: Don't clear cart here - it causes a flash of empty state
      // Cart will be cleared on the payment callback page after successful payment
      // (location.assign over `href =` — global assignment bails React Compiler)
      // Klump navigates to the BNPL launcher, which records the start
      // from the widget's onOpen: firing here would strand an unmatched
      // start when the launcher lookup, SDK load, or widget fails
      // before Klump opens.
      if (paymentMethod !== 'klump') {
        setInitializedReference(paymentResult.reference);
        capturePaymentStarted(paymentResult.reference);
      }
      redirect(paymentResult.authorization_url);
      return;
    } else if (paymentResult.success && paymentResult.checkout_url) {
      // Juicyway uses checkout_url
      setInitializedReference(paymentResult.reference);
      capturePaymentStarted(paymentResult.reference);
      redirect(paymentResult.checkout_url);
      return;
    } else {
      throw new Error('Payment initialization failed: No auth URL returned');
    }
  } else if (paymentMethod === 'credit_direct') {
    const { openCheckoutCreditDirect } = await loadCheckoutModule(
      () => import('./open-checkout-credit-direct')
    );
    await openCheckoutCreditDirect({
      merchantSlug: merchant.slug || '',
      order,
      amount: paymentAmount,
      currency: orderChargeCurrency,
      orderNumber: createdOrderNumber,
      total,
      customer: {
        email: customerEmail,
        phone: customerPhone,
        name: customerName,
      },
      items: orderItems,
      onPaymentStarted: (reference) => {
        setInitializedReference(reference);
        capturePaymentStarted(reference);
      },
      onIdle: releaseLock,
      navigate: (path) => navigate(path),
    });
    return;
  } else if (paymentMethod === 'credpal') {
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
            paymentMethod,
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
            paymentMethod,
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
    return;
  } else {
    const { completeCheckoutOrder } = await loadCheckoutModule(
      () => import('./complete-checkout-order')
    );
    const completion =
      paymentMethod === 'invoice'
        ? { kind: 'invoice' as const }
        : paymentMethod === 'payforme'
          ? { kind: 'payforme' as const, payerName: payForMeDetails.name }
          : { kind: 'standard' as const };
    await completeCheckoutOrder({
      order,
      checkoutFingerprint,
      completion,
      clearPendingCheckoutOrder,
      clearCheckoutSession,
      clearCart,
      pushSuccessRoute: (path) => navigate(path),
    });
  }
}
