'use client';

import { toast } from '@/hooks/use-toast';
import type { buildCheckoutOrderItems } from '@/lib/checkout/build-order-items';
import { prepareCheckoutOrderSubmission } from '../prepare-checkout-order-submission';
import type { SharedCartOrderBinding } from '../types';
import { KLUMP_WALLET_CREDIT_UNAVAILABLE_TOAST } from '../utils';
import { beginCheckoutOrderSubmission } from './begin-checkout-order-submission';
import { buildCheckoutOrderSubmissionOptions } from './build-checkout-order-submission-options';
import type { CheckoutOrderSubmissionContext } from './checkout-order-submission-types';
import { podCheckoutGuards } from './guard-pod-checkout-subset';
import {
  CheckoutChunkLoadError,
  loadCheckoutModule,
} from './load-checkout-module';
import { notifyCheckoutChunkLoadError } from './notify-checkout-chunk-load-error';

const UNAVAILABLE_GATEWAY_MESSAGES: Partial<Record<string, string>> = {
  'bank-transfer-unavailable': 'Bank transfer is not available for this store yet. Please choose a different payment method.',
  'paystack-unavailable': 'Paystack is not available for this store yet. Please choose a different payment method.',
  'korapay-unavailable': 'Korapay is not available for this store yet. Please choose a different payment method.',
  'redvault-unavailable': 'Pay with UBA is not available right now. Please choose a different payment method.',
};

/** Own submit validation, resume dispatch, issue recovery, and fresh-order handoff. */
export function useCheckoutOrderSubmission(
  context: CheckoutOrderSubmissionContext
) {
  const handlePlaceOrder = async () => {
    const merchant = await beginCheckoutOrderSubmission(context);
    if (!merchant) return;
    const { cart, navigation, payment, processing } = context;
    const { session: paymentSession } = payment;
    try {
      if (podCheckoutGuards.blockIfScopedGroupUnresolved(context)) return;

      processing.setIsProcessing(true);
      const { guardOxygenOrderSubmission } = await loadCheckoutModule(
        () => import('./guard-oxygen-order-submission')
      );
      if (await guardOxygenOrderSubmission(context, merchant.id)) return;
      const submissionOptions = buildCheckoutOrderSubmissionOptions(
        context,
        merchant.id
      );
      const prepared = prepareCheckoutOrderSubmission(submissionOptions);

    if (prepared.kind === 'issue') {
      const { handleTerminalRedvaultDeliveryIssue } = await loadCheckoutModule(
        () => import('./handle-terminal-redvault-delivery-issue')
      );
      if (
        await handleTerminalRedvaultDeliveryIssue(
          context,
          merchant,
          submissionOptions,
          prepared.issue
        )
      )
        return;
      if (prepared.issue === 'delivery-option') {
        toast({ title: 'Select Delivery Option', description: 'Please select a delivery option before placing your order.', variant: 'destructive' });
        navigation.setCurrentStep('delivery');
        navigation.setCompletedSteps((p) => ({ ...p, delivery: false }));
        processing.setIsProcessing(false);
        processing.isOrderInFlightRef.current = false;
        return;
      }
      const gatewayMsg = UNAVAILABLE_GATEWAY_MESSAGES[prepared.issue];
      if (gatewayMsg) {
        toast({ title: 'Payment Unavailable', description: gatewayMsg, variant: 'destructive' });
        processing.setIsProcessing(false);
        processing.isOrderInFlightRef.current = false;
        return;
      }
      if (prepared.issue === 'klump-unavailable') {
        toast(KLUMP_WALLET_CREDIT_UNAVAILABLE_TOAST);
        processing.releaseSubmission();
        return;
      }
      if (prepared.issue === 'incomplete-address') {
        toast({
          title: 'Incomplete Address',
          description: 'Please enter your full address (Street, City, State).',
          variant: 'destructive',
        });
        processing.setIsProcessing(false);
        navigation.setCompletedSteps((p) => ({ ...p, delivery: false }));
        processing.isOrderInFlightRef.current = false;
        navigation.setCurrentStep('delivery');
        return;
      }
      toast({
        title:
          prepared.issue === 'delivery-required'
            ? 'Delivery option required'
            : 'Shipping rate expired',
        description:
          prepared.issue === 'delivery-required'
            ? 'Please select a delivery option to continue.'
            : 'Please select a delivery option again.',
        variant: 'destructive',
      });
      processing.releaseSubmission();
      return;
    }

    const { handleSharedRedvaultReview } = await loadCheckoutModule(
      () => import('../handlers/handle-shared-redvault-review')
    );
    if (await handleSharedRedvaultReview(context, merchant, prepared)) return;
    // Review the authoritative version first and bind submission to it; a
    // stale review stops so the shopper confirms changed lines before retry.
    let sharedCartBinding: SharedCartOrderBinding | null = null;
    let sharedCartSessionExpiresAtMonotonicMs: number | null = null;
    let sharedCartSessionExpiresAtEpochMs: number | null = null;
    let reviewedCheckoutItemsResult: ReturnType<typeof buildCheckoutOrderItems> | null = null;
    if (cart.sharedCartEnabled && !cart.sharedCartRef) {
      toast({
        title: 'Cart Syncing',
        description:
          'Your cart is still connecting. Wait a moment and submit again.',
        variant: 'destructive',
      });
      processing.releaseSubmission();
      return;
    }
    if (cart.sharedCartRef) {
      if (await podCheckoutGuards.blockIfSharedCartSubsetUnresolved(context))
        return;
      // Wait for clean sync so order items match the pinned reviewed version.
      if (cart.sharedCartSyncStatus !== 'synced') {
        toast({
          title:
            cart.sharedCartSyncStatus === 'error'
              ? 'Cart Sync Failed'
              : 'Cart Syncing',
          description:
            cart.sharedCartSyncStatus === 'error'
              ? 'Your cart could not sync. Retry the sync and submit again.'
              : 'Your cart is still syncing. Wait a moment and submit again.',
          variant: 'destructive',
        });
        processing.releaseSubmission();
        return;
      }
      const [
        { prepareSharedCartCheckout, reviewedCheckoutItems },
        { buildSharedCartPrepareInput },
        { calculateCartItemSubtotal },
        { buildCheckoutOrderItems },
      ] = await Promise.all([
        loadCheckoutModule(
          () => import('@/hooks/cart/shared-cart-checkout-client')
        ),
        loadCheckoutModule(() => import('./build-shared-cart-prepare-input')),
        loadCheckoutModule(
          () => import('@/lib/checkout/cart-entitlement-sanitizer')
        ),
        loadCheckoutModule(() => import('@/lib/checkout/build-order-items')),
      ]);
      const review = await prepareSharedCartCheckout(
        buildSharedCartPrepareInput(
          cart.sharedCartRef,
          paymentSession.method,
          cart.selectedSharedCartLineIds
        ),
        merchant?.slug
      );
      if (!review.ok) {
        const isRefresh = review.code === 'refresh_required';
        if (isRefresh) await cart.refreshSharedCart?.();
        toast({
          title: isRefresh ? 'Cart Changed' : 'Checkout Unavailable',
          description: isRefresh
            ? 'Your cart changed during checkout. Review the updated cart and submit again.'
            : 'We could not review your cart. Please try again.',
          variant: 'destructive',
        });
        processing.releaseSubmission();
        return;
      }
      // The reviewed subtotal is items-only: assurance is priced per
      // order item at binding time, so comparing against the
      // assurance-inclusive checkoutCartTotal would reject every
      // insured cart. checkoutCart is already entitlement-sanitized,
      // hence the permissive flag on the recompute.
      if (
        review.review.unavailableCount > 0 ||
        review.review.lines.some((line) => !line.available)
      ) {
        await cart.refreshSharedCart?.();
        toast({
          title: 'Update Your Cart',
          description:
            'Some items are unavailable. Review your updated cart and submit again.',
          variant: 'destructive',
        });
        processing.releaseSubmission();
        return;
      }
      // The reviewed subtotal is items-only: assurance is priced per
      // order item at binding time, so comparing against the
      // assurance-inclusive checkoutCartTotal would reject every
      // insured cart. checkoutCart is already entitlement-sanitized,
      // hence the permissive flag on the recompute.
      if (
        Math.abs(
          review.review.subtotalMinor / 100 -
            calculateCartItemSubtotal(cart.checkoutCart, true)
        ) > 0.005
      ) {
        await cart.refreshSharedCart?.();
        toast({
          title: 'Prices Updated',
          description:
            'Prices changed during checkout. Review the updated cart and submit again.',
          variant: 'destructive',
        });
        processing.releaseSubmission();
        return;
      }
      const reviewedItems = reviewedCheckoutItems(cart.checkoutCart, review.review);
      if (!reviewedItems) {
        await cart.refreshSharedCart?.();
        toast({ title: 'Cart Changed', description: 'Your cart changed during checkout. Review the updated cart and submit again.', variant: 'destructive' });
        processing.releaseSubmission();
        return;
      }
      reviewedCheckoutItemsResult = buildCheckoutOrderItems(reviewedItems);
      sharedCartBinding = {
        cart_id: review.review.cartId,
        cart_version: review.review.cartVersion,
        checkout_generation: review.review.generation,
        checkout_session_id: review.review.checkoutSessionId,
      };
      sharedCartSessionExpiresAtMonotonicMs =
        review.sessionExpiresAtMonotonicMs;
      sharedCartSessionExpiresAtEpochMs = review.sessionExpiresAtEpochMs;
    }

      const { submitPreparedCheckout } = await loadCheckoutModule(
        () => import('../handlers/submit-prepared-checkout')
      );

      if (sharedCartBinding) {
        const { isSharedCartCheckoutDeadlineExpired } = await loadCheckoutModule(
          () => import('@/hooks/cart/shared-cart-checkout-deadline')
        );
        if (
          isSharedCartCheckoutDeadlineExpired(
            sharedCartSessionExpiresAtMonotonicMs,
            sharedCartSessionExpiresAtEpochMs
          )
        ) {
          toast({
            title: 'Checkout Unavailable',
            description:
              'Your checkout review expired. Please review your cart again.',
            variant: 'destructive',
          });
          processing.releaseSubmission();
          return;
        }
      }

      await submitPreparedCheckout(
        { ...context, merchant },
        sharedCartBinding
          ? {
              ...prepared,
              identity: {
                ...prepared.identity,
                ...(reviewedCheckoutItemsResult
                  ? { items: reviewedCheckoutItemsResult }
                  : {}),
                sharedCartBinding,
              },
            }
          : prepared
      );
    } catch (error) {
      if (!(error instanceof CheckoutChunkLoadError)) {
        processing.releaseSubmission();
        throw error;
      }
      notifyCheckoutChunkLoadError(error, processing.releaseSubmission, 'Checkout submission chunk load failed:');
    }
  };

  return { handlePlaceOrder };
}
