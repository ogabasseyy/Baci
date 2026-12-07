'use client';

import {
  buildCheckoutFunnelProperties,
  CHECKOUT_FUNNEL_EVENTS,
  getCheckoutPaymentIntent,
} from '@baci/shared/contracts';

import { ChevronRight, Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  isBankTransferCheckoutAvailable,
  isKorapayCheckoutAvailable,
  isPaystackCheckoutAvailable,
} from '@/lib/checkout/payment-gateway-availability';
import { captureClientEvent } from '@/lib/posthog/capture-client-event';
import type { PaymentMethod } from '../types';
import { CheckoutStepSection } from './CheckoutStepSection';
import { DeferredPaymentOptionsPanel } from './DeferredPaymentOptionsPanel';
import type { PaymentStepProps } from './payment-step.types';
import {
  hasAnyInstallmentOption,
  isKlumpEligible,
  isNgnChargeCurrency,
  isPaymentMethodAvailable,
} from './payment-step-availability';

export function PaymentStep({
  currentStep,
  focusOnActivate,
  completedSteps,
  paymentTab,
  setPaymentTab,
  paymentMethod,
  setPaymentMethod,
  isProcessing,
  isPayForMeValid,
  isDeliveryValid,
  payForMeDetails,
  setPayForMeDetails,
  billingCompanyName,
  setBillingCompanyName,
  invoiceDueDays,
  setInvoiceDueDays,
  newsletterOptIn,
  setNewsletterOptIn,
  handlePlaceOrder,
  setCurrentStep,
  merchant,
  user,
  oxygenAllowed = false,
  remainingAmount,
  orderAmount,
  currency = 'NGN',
  redvaultAvailable,
  redvaultStatus,
  redvaultSummary,
  redvaultOrderReady,
  podEligible = true,
  podLoading = false,
  podReasonMessage = null,
}: PaymentStepProps) {
  // Paystack (and its DVA-backed bank transfer) settle NGN only — the
  // initialize API rejects them for non-NGN orders with UNSUPPORTED_CURRENCY,
  // so their country/subaccount availability alone must not surface them on a
  // non-NGN checkout.
  const ngnRailsAvailable = isNgnChargeCurrency(currency);
  const paystackCheckoutAvailable =
    ngnRailsAvailable && isPaystackCheckoutAvailable(merchant);
  const korapayCheckoutAvailable = isKorapayCheckoutAvailable(
    merchant,
    currency
  );
  const bankTransferCheckoutAvailable =
    ngnRailsAvailable && isBankTransferCheckoutAvailable(merchant);
  const redvaultCheckoutAvailable = ngnRailsAvailable && redvaultAvailable;
  const redvaultHasEligibleItems = redvaultSummary?.eligibleSubtotalKobo !== 0;
  const hasAvailableSelectedPaymentMethod = isPaymentMethodAvailable({
    paymentMethod,
    oxygenAllowed,
    paystackCheckoutAvailable,
    korapayCheckoutAvailable,
    bankTransferCheckoutAvailable,
    redvaultAvailable: redvaultCheckoutAvailable && redvaultHasEligibleItems,
    featureSettings: merchant?.feature_settings,
    currency,
    orderAmount,
    payableAmount: remainingAmount,
    podEligible,
    podLoading,
  });
  const oxygenEligible = isPaymentMethodAvailable({
    paymentMethod: 'oxygen',
    oxygenAllowed,
    paystackCheckoutAvailable,
    korapayCheckoutAvailable,
    bankTransferCheckoutAvailable,
    featureSettings: merchant?.feature_settings,
    currency,
    orderAmount,
    payableAmount: remainingAmount,
  });
  const klumpEligible = isKlumpEligible({
    featureSettings: merchant?.feature_settings,
    currency,
    orderAmount,
    payableAmount: remainingAmount,
  });
  const creditDirectEligible = isPaymentMethodAvailable({
    paymentMethod: 'credit_direct',
    oxygenAllowed,
    paystackCheckoutAvailable,
    korapayCheckoutAvailable,
    bankTransferCheckoutAvailable,
    featureSettings: merchant?.feature_settings,
    currency,
    orderAmount,
    payableAmount: remainingAmount,
  });
  const hasInstallmentOptions = hasAnyInstallmentOption({
    oxygenAllowed,
    featureSettings: merchant?.feature_settings,
    currency,
    orderAmount,
    payableAmount: remainingAmount,
  });
  const payForMeEligible = isPaymentMethodAvailable({
    paymentMethod: 'payforme',
    oxygenAllowed,
    paystackCheckoutAvailable,
    korapayCheckoutAvailable,
    bankTransferCheckoutAvailable,
    featureSettings: merchant?.feature_settings,
    currency,
    orderAmount,
    payableAmount: remainingAmount,
  });

  const handlePaymentMethodChange = (method: PaymentMethod) => {
    setPaymentMethod(method);
    if (method) {
      captureClientEvent(
        CHECKOUT_FUNNEL_EVENTS.paymentMethodSelected,
        buildCheckoutFunnelProperties({
          channel: 'web',
          currency,
          paymentIntent: getCheckoutPaymentIntent(method),
          paymentMethod: method,
          source: 'web_checkout',
        })
      );
    }
  };

  const [hasOpenedPaymentStep, setHasOpenedPaymentStep] = useState(
    currentStep === 'payment'
  );
  useEffect(() => {
    if (currentStep === 'payment') {
      setHasOpenedPaymentStep(true);
    }
  }, [currentStep]);
  const shouldRenderPaymentOptions =
    currentStep === 'payment' || hasOpenedPaymentStep;

  useEffect(() => {
    if (paymentMethod && !hasAvailableSelectedPaymentMethod) {
      setPaymentMethod('');
    }
  }, [hasAvailableSelectedPaymentMethod, paymentMethod, setPaymentMethod]);

  return (
    <CheckoutStepSection
      id="checkout-payment"
      focusOnActivate={focusOnActivate}
      title="Payment Method"
      number={3}
      active={currentStep === 'payment'}
      completed={hasAvailableSelectedPaymentMethod}
      disabled={!completedSteps.delivery}
      onOpen={() => setCurrentStep('payment')}
    >
      {shouldRenderPaymentOptions && (
        <DeferredPaymentOptionsPanel
          paymentTab={paymentTab}
          setPaymentTab={setPaymentTab}
          paymentMethod={paymentMethod}
          setPaymentMethod={handlePaymentMethodChange}
          paystackCheckoutAvailable={paystackCheckoutAvailable}
          korapayCheckoutAvailable={korapayCheckoutAvailable}
          bankTransferCheckoutAvailable={bankTransferCheckoutAvailable}
          featureSettings={merchant?.feature_settings}
          klumpEligible={klumpEligible}
          creditDirectEligible={creditDirectEligible}
          oxygenEligible={oxygenEligible}
          payForMeAvailable={payForMeEligible}
          hasInstallmentOptions={hasInstallmentOptions}
          currency={currency}
          redvaultAvailable={redvaultCheckoutAvailable}
          redvaultStatus={redvaultStatus}
          redvaultSummary={redvaultSummary}
          podEligible={podEligible}
          podLoading={podLoading}
          podReasonMessage={podReasonMessage}
          billingCompanyName={billingCompanyName}
          setBillingCompanyName={setBillingCompanyName}
          invoiceDueDays={invoiceDueDays}
          setInvoiceDueDays={setInvoiceDueDays}
          payForMeDetails={payForMeDetails}
          setPayForMeDetails={setPayForMeDetails}
        />
      )}

      {/* Mobile/Inline Place Order Button for Payment Step */}
      <div className="pt-4 lg:hidden">
        {/* Newsletter Opt-in (Mobile) */}
        {!user && (
          <label
            htmlFor="newsletter-mobile-opt-in"
            className="flex items-start gap-3 cursor-pointer group mb-4 px-1"
          >
            <div className="relative flex items-center pt-0.5">
              <input
                id="newsletter-mobile-opt-in"
                name="newsletterOptIn"
                type="checkbox"
                checked={newsletterOptIn}
                onChange={(e) => setNewsletterOptIn(e.target.checked)}
                className="peer size-4 rounded border-gray-300 text-store-primary focus:ring-store-primary"
              />
            </div>
            <span className="text-xs text-gray-600 group-hover:text-gray-900 transition-colors">
              Email me with exclusive offers and new product drops.
            </span>
          </label>
        )}
        <button
          type="button"
          onClick={handlePlaceOrder}
          aria-label={
            paymentMethod === 'invoice'
              ? 'Get a Proforma Invoice for mobile'
              : undefined
          }
          disabled={
            isProcessing ||
            !isDeliveryValid ||
            (remainingAmount > 0 && !hasAvailableSelectedPaymentMethod) ||
            (paymentMethod === 'uba_redvault' &&
              (redvaultStatus === 'pending' || redvaultStatus === 'held')) ||
            (paymentMethod === 'payforme' && !isPayForMeValid)
          }
          className="w-full bg-store-primary hover:bg-store-primary/90 disabled:bg-gray-300 disabled:text-gray-500 disabled:cursor-not-allowed text-white font-bold py-3.5 px-4 rounded-xl flex items-center justify-center gap-2 transition-all shadow-lg hover:shadow-store-primary/20 active:scale-[0.98]"
        >
          {isProcessing ? (
            <Loader2 className="animate-spin" size={20} />
          ) : paymentTab === 'installments' ? (
            'Begin Process'
          ) : paymentMethod === 'invoice' ? (
            'Get a Proforma Invoice'
          ) : paymentMethod === 'payforme' ? (
            'Send Payment Link'
          ) : paymentMethod === 'uba_redvault' && redvaultOrderReady ? (
            'Review and continue to UBA'
          ) : (
            'Place Order'
          )}
          {!isProcessing && <ChevronRight size={20} />}
        </button>
      </div>
    </CheckoutStepSection>
  );
}
