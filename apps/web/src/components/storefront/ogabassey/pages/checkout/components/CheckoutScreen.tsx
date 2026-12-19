'use client';

import type { ComponentProps } from 'react';
import { DiscountCodeInput } from '@/components/storefront/checkout/discount-code-input';
import { MobileOrderSummary } from '../../../components/MobileCheckoutComponents';
import type { OxygenCheckoutSlots } from '../../checkout-page';
import type { deriveCheckoutOrderSummaryPresentation } from '../derive-checkout-order-summary-presentation';
import type { useCheckoutFinancialSession } from '../hooks/use-checkout-financial-session';
import { CheckoutHeader } from './CheckoutHeader';
import { CheckoutPageHeading } from './CheckoutPageHeading';
import { CheckoutPaymentSessionOverlays } from './CheckoutPaymentSessionOverlays';
import {
  CheckoutStepComposition,
  type CheckoutStepCompositionSession,
} from './CheckoutStepComposition';
import { checkoutScreenStyles } from './checkout-screen-styles';
import { DeferredCheckoutAuthModal as CheckoutAuthModal } from './DeferredCheckoutAuthModal';
import { DesktopOrderSummary } from './DesktopOrderSummary';

export interface CheckoutScreenProps extends OxygenCheckoutSlots {
  page: {
    onReturnToCart: () => void;
    merchantName?: string | null;
    shareEarn?: boolean;
    formatCurrency: (amount: number) => string;
    checkoutGroupBanner?: {
      group: 'pod' | 'prepaid';
      activeCount: number;
      remainingCount: number;
    } | null;
  };
  auth: ComponentProps<typeof CheckoutAuthModal>;
  overlays: Omit<
    ComponentProps<typeof CheckoutPaymentSessionOverlays>,
    'merchantName' | 'formatCurrency'
  >;
  summary: {
    presentation: ReturnType<typeof deriveCheckoutOrderSummaryPresentation>;
    payment: ReturnType<typeof useCheckoutFinancialSession>['paymentSession'];
  };
  steps: CheckoutStepCompositionSession;
}

/** Renders the checkout screen from the existing form, payment, and summary sessions. */
export function CheckoutScreen({
  page,
  auth,
  overlays,
  summary,
  steps,
  oxygenStep,
  oxygenSummary,
  oxygenMobileSummary,
}: CheckoutScreenProps) {
  const { presentation, payment } = summary;

  return (
    <div className="ogabassey-checkout-page min-h-screen bg-gray-50/50 pb-20 flex flex-col">
      <style>{checkoutScreenStyles}</style>
      <CheckoutHeader onReturnToCart={page.onReturnToCart} />
      {auth.isOpen && (
        <CheckoutAuthModal
          isOpen={auth.isOpen}
          onOpenChange={auth.onOpenChange}
          onSuccess={auth.onSuccess}
        />
      )}
      <CheckoutPaymentSessionOverlays
        {...overlays}
        merchantName={page.merchantName}
        formatCurrency={page.formatCurrency}
      />
      <div className="ogabassey-checkout-page__content w-full px-4 sm:px-6 lg:px-8 py-8">
        <CheckoutPageHeading />
        {page.checkoutGroupBanner && (
          <div
            role="status"
            className="mb-4 rounded-2xl border border-store-primary/25 bg-store-primary/10 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm text-store-background-text"
          >
            <span>
              Checking out{' '}
              <strong>
                {page.checkoutGroupBanner.activeCount}{' '}
                {page.checkoutGroupBanner.group === 'pod'
                  ? 'Pay on Delivery'
                  : 'online-only'}{' '}
                {page.checkoutGroupBanner.activeCount === 1 ? 'item' : 'items'}
              </strong>{' '}
              — {page.checkoutGroupBanner.remainingCount}{' '}
              {page.checkoutGroupBanner.remainingCount === 1 ? 'item' : 'items'}{' '}
              will remain in your cart.
            </span>
            <button
              type="button"
              onClick={page.onReturnToCart}
              className="font-bold text-store-primary underline underline-offset-2 hover:opacity-85 transition-opacity"
            >
              Switch group
            </button>
          </div>
        )}
        {oxygenStep
          ? oxygenMobileSummary && (
              <div className="lg:hidden">{oxygenMobileSummary}</div>
            )
          : presentation.showMobile && (
              <MobileOrderSummary {...presentation.mobile} />
            )}
        {!oxygenStep && presentation.discount.visible && (
          <div className="mt-4">
            <DiscountCodeInput
              shareEarn={page.shareEarn}
              merchantId={presentation.discount.merchantId}
              cartTotal={presentation.discount.cartTotal}
              currencyCountryCode={presentation.discount.currencyCountryCode}
              payoutCurrency={presentation.discount.payoutCurrency}
              productIds={presentation.discount.productIds}
              appliedDiscount={payment.discount.applied}
              onApply={payment.discount.setApplied}
              onRemove={() => payment.discount.setApplied(null)}
            />
          </div>
        )}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12">
          {oxygenStep ? (
            <div className="lg:col-span-8 space-y-6">{oxygenStep}</div>
          ) : (
            <CheckoutStepComposition session={steps} />
          )}
          {oxygenSummary ? (
            <div
              className={`${oxygenMobileSummary ? 'hidden lg:block' : ''} lg:col-span-4`}
            >
              {oxygenSummary}
            </div>
          ) : (
            <DesktopOrderSummary {...presentation.desktop} />
          )}
        </div>
      </div>
    </div>
  );
}
