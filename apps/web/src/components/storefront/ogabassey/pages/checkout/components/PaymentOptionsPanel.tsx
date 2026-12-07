import { Banknote, CalendarDays, FileText, Truck, Users } from 'lucide-react';
import creditDirectLogo from '@/../public/partners/credit-direct-filled.png';
import oxygenLogo from '@/../public/partners/oxygen-x-filled.png';
import { useContext, useEffect } from 'react';
import {
  BankTransferLogo,
  JuicywayLogo,
  KorapayLogo,
  PaystackLogo,
} from '../../../components/PaymentLogos';
import type { PaymentTab } from '../types';
import type { PaymentOptionsPanelProps } from './payment-options-panel.types';
import { BankCardOfferOptionsContext } from './bank-card-offer-options-context';
import { BankCardOfferOptions } from './BankCardOfferOptions';
import { PaymentInstallmentDetails } from './PaymentInstallmentDetails';
import { PaymentOptionCard } from './PaymentOptionCard';
import { PaymentScheduleCard } from './PaymentScheduleCard';
import { PayForMeFields } from './PayForMeFields';
import { ProformaInvoiceFields } from './ProformaInvoiceFields';
import { FinanceProviderOption } from './FinanceProviderOption';
import {
  RedvaultPaymentOption,
} from './redvault/RedvaultPaymentOption';
import {
  isNgnChargeCurrency,
} from './payment-step-availability';



export function PaymentOptionsPanel({
  paymentTab,
  setPaymentTab,
  paymentMethod,
  setPaymentMethod,
  paystackCheckoutAvailable,
  korapayCheckoutAvailable,
  bankTransferCheckoutAvailable,
  featureSettings,
  creditDirectEligible,
  oxygenEligible = false,
  payForMeAvailable,
  hasInstallmentOptions,
  currency,
  redvaultAvailable,
  redvaultStatus,
  redvaultSummary,
  podEligible = true,
  podLoading = false,
  podReasonMessage = null,
  billingCompanyName = '',
  setBillingCompanyName,
  invoiceDueDays,
  setInvoiceDueDays,
  payForMeDetails = { name: '', contact: '', note: '' },
  setPayForMeDetails,
}: PaymentOptionsPanelProps) {
  const bankOfferModel = useContext(BankCardOfferOptionsContext);
  // Juicyway and Credit Direct can only ever charge NGN (see
  // resolveChargeCurrency), so their feature flags alone must not surface
  // them on a non-NGN checkout.
  const ngnOnlyRailsAvailable = isNgnChargeCurrency(currency);
  const canUsePayForMe =
    payForMeAvailable ??
    Boolean(
      paystackCheckoutAvailable ||
        bankTransferCheckoutAvailable ||
        korapayCheckoutAvailable ||
        (featureSettings?.juicyway_enabled === true && ngnOnlyRailsAvailable) ||
        hasInstallmentOptions
    );
  useEffect(() => {
    if (
      (!hasInstallmentOptions && paymentTab === 'installments') ||
      (!canUsePayForMe && paymentTab === 'pay_for_me')
    ) {
      // Keep parent tab state aligned with the visible full-payment panel so a
      // later return of eligibility cannot jump back while another method stays
      // selected.
      setPaymentTab('full');
    }
  }, [canUsePayForMe, hasInstallmentOptions, paymentTab, setPaymentTab]);
  const visiblePaymentTab =
    (paymentTab === 'installments' && !hasInstallmentOptions) ||
    (paymentTab === 'pay_for_me' && !canUsePayForMe)
      ? 'full'
      : paymentTab;
  const selectPaymentTab = (nextTab: PaymentTab) => {
    if (nextTab === visiblePaymentTab) return;
    setPaymentTab(nextTab);
    if (nextTab === 'pay_for_me') {
      setPaymentMethod('payforme');
      return;
    }
    setPaymentMethod('');
  };

  return (
    <div role="group" aria-label="Payment schedule" className="grid gap-3">
      <PaymentScheduleCard title="Pay in Full" subtitle="Pay now — we start processing your order right away" icon={Banknote} selected={visiblePaymentTab === 'full'} onSelect={() => selectPaymentTab('full')}>
        <div className="space-y-3 animate-in fade-in">
          <p className="text-xs text-store-background-text/60">Choose how you'd like to pay:</p>
          <div className="grid grid-cols-1 gap-3">
            {/* Invoice lives on its own "Create Proforma Invoice" tab
              below: a second invoice card here would duplicate it. */}
            <RedvaultPaymentOption
              available={redvaultAvailable}
              onSelect={() => setPaymentMethod('uba_redvault')}
              selected={paymentMethod === 'uba_redvault'}
              status={redvaultStatus}
              summary={redvaultSummary}
            />
            <BankCardOfferOptions />
            {paystackCheckoutAvailable && (
              <PaymentOptionCard
                method="paystack"
                paymentMethod={bankOfferModel?.selectedId || bankOfferModel?.recovery?.active ? '' : paymentMethod}
                setPaymentMethod={setPaymentMethod}
                title="Pay with Card"
                description="Visa, Mastercard, Verve, Apple Pay & Google Pay via Paystack"
                badge={{
                  label: 'Popular',
                  className: 'bg-store-primary/10 text-store-primary',
                }}
                icon={<PaystackLogo className="size-6" />}
              />
            )}
            {bankTransferCheckoutAvailable && (
              <PaymentOptionCard
                method="bank_transfer"
                paymentMethod={paymentMethod}
                setPaymentMethod={setPaymentMethod}
                title="Pay with Bank Transfer"
                description="Pay to a dedicated virtual account"
                badge={{
                  label: 'Automatic',
                  className: 'bg-store-primary/10 text-store-primary',
                }}
                icon={<BankTransferLogo className="size-6" />}
              />
            )}
            {korapayCheckoutAvailable && (
              <PaymentOptionCard
                method="korapay"
                paymentMethod={paymentMethod}
                setPaymentMethod={setPaymentMethod}
                title="Korapay"
                description="Card payments across Africa"
                icon={<KorapayLogo className="size-6" />}
              />
            )}
            {featureSettings?.juicyway_enabled === true &&
              ngnOnlyRailsAvailable && (
                <PaymentOptionCard
                  method="juicyway"
                  paymentMethod={paymentMethod}
                  setPaymentMethod={setPaymentMethod}
                  title="Pay with Crypto"
                  description="USDT, USDC"
                  icon={<JuicywayLogo className="size-6" />}
                />
              )}
            {featureSettings?.pay_on_delivery_enabled === true &&
              !podLoading &&
              podEligible && (
                <PaymentOptionCard
                  method="pod"
                  paymentMethod={paymentMethod}
                  setPaymentMethod={setPaymentMethod}
                  title="Pay on Delivery"
                  description="Pay when you receive your items"
                  icon={
                    <div className="size-8 bg-store-background-text/10 rounded-lg flex items-center justify-center">
                      <Truck
                        size={16}
                        className="text-store-background-text/70"
                      />
                    </div>
                  }
                />
              )}
            {featureSettings?.pay_on_delivery_enabled === true &&
              !podLoading &&
              !podEligible &&
              podReasonMessage && (
                <div
                  role="status"
                  className="flex items-start gap-2.5 rounded-xl border border-store-border bg-store-background-text/5 px-3.5 py-2.5 text-xs text-store-background-text/75"
                >
                  <Truck
                    size={15}
                    className="mt-0.5 shrink-0 text-store-background-text/50"
                    aria-hidden="true"
                  />
                  <span>
                    <strong className="font-semibold text-store-background-text">
                      Pay on Delivery unavailable:
                    </strong>{' '}
                    {podReasonMessage}
                  </span>
                </div>
              )}
          </div>
        </div>
      </PaymentScheduleCard>
      {hasInstallmentOptions && <PaymentScheduleCard title="Pay Small Small" subtitle="Split your payment into monthly installments" icon={CalendarDays} selected={visiblePaymentTab === 'installments'} onSelect={() => selectPaymentTab('installments')}>
        <div className="space-y-3 animate-in fade-in">
          <p className="text-xs text-store-background-text/60">Flexible payment options:</p>
          <div className="grid grid-cols-1 gap-3">
            {oxygenEligible && (
              <FinanceProviderOption provider="oxygen" selected={paymentMethod === 'oxygen'} onSelect={setPaymentMethod} logo={oxygenLogo} />
            )}
            {(creditDirectEligible ??
              (featureSettings?.credit_direct_enabled === true &&
                ngnOnlyRailsAvailable)) && (
              <FinanceProviderOption provider="credit_direct" selected={paymentMethod === 'credit_direct'} onSelect={setPaymentMethod} logo={creditDirectLogo} />
            )}
          </div>

          {paymentMethod !== 'credit_direct' && <PaymentInstallmentDetails paymentMethod={paymentMethod} />}
        </div>
      </PaymentScheduleCard>}
      {canUsePayForMe && <PaymentScheduleCard title="Pay for Me" subtitle="Send a payment link so someone else can pay in full or installments" icon={Users} selected={visiblePaymentTab === 'pay_for_me'} onSelect={() => selectPaymentTab('pay_for_me')}>
        <div className="space-y-3 animate-in fade-in">
          <div className="grid grid-cols-1 gap-3">
            <PaymentOptionCard
              method="payforme"
              paymentMethod={paymentMethod}
              setPaymentMethod={setPaymentMethod}
              title="Send a Pay for Me Link"
              description="Let a friend or family member pay in full or in installments"
              icon={<Users className="size-6 text-store-background-text" />}
            />
          </div>
          {setPayForMeDetails && (
            <PayForMeFields
              details={payForMeDetails}
              onChange={setPayForMeDetails}
            />
          )}
        </div>
      </PaymentScheduleCard>}
      <PaymentScheduleCard title="Create Proforma Invoice" subtitle="Send it to your company" icon={FileText} selected={visiblePaymentTab === 'invoice'} onSelect={() => selectPaymentTab('invoice')}>
        <div className="space-y-3 animate-in fade-in">
          <p className="text-xs text-store-background-text/60">
            Need a document for your company or procurement team?
          </p>
          <div className="grid grid-cols-1 gap-3">
            <PaymentOptionCard
              method="invoice"
              paymentMethod={paymentMethod}
              setPaymentMethod={setPaymentMethod}
              title="Create Proforma Invoice"
              description="Send it to your company"
              icon={<FileText className="size-6 text-store-background-text" />}
            />
          </div>
          {(setBillingCompanyName || setInvoiceDueDays) && (
            <ProformaInvoiceFields
              billingCompanyName={billingCompanyName}
              setBillingCompanyName={setBillingCompanyName}
              invoiceDueDays={invoiceDueDays}
              setInvoiceDueDays={setInvoiceDueDays}
            />
          )}
        </div>
      </PaymentScheduleCard>
    </div>
  );
}
