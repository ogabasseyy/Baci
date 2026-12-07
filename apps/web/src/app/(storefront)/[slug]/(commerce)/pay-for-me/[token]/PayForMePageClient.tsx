'use client';

import { AlertCircle, CheckCircle2, Loader2, Lock } from 'lucide-react';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import { formatCurrency as formatCurrencyForCode } from '@/lib/currency';
import type { PayForMeRequestPayload } from '@/lib/payments/pay-for-me-request';
import { PayForMeOrderSummaryCard } from './PayForMeOrderSummaryCard';
import { PayForMePaymentPanels } from './PayForMePaymentPanels';
import { PayForMeTransferDetails } from './PayForMeTransferDetails';
import { usePayForMePayment } from './use-pay-for-me-payment';

interface PayForMePageClientProps {
  initialData: PayForMeRequestPayload;
  initialReference: string | null;
  initialMethod?: 'credit_direct' | null;
}

export function PayForMePageClient({
  initialData,
  initialReference,
  initialMethod = null,
}: PayForMePageClientProps) {
  const merchantCtx = useMerchantSafe();
  const basePath = merchantCtx?.basePath ?? '';
  const state = usePayForMePayment({
    initialData,
    initialReference,
    initialMethod,
    basePath,
  });
  const { data } = state;

  const amountText = formatCurrencyForCode(
    data.outstanding_balance,
    data.merchant.country,
    undefined,
    data.currency
  );

  const hasAnyMethod =
    state.options.fullMethods.length > 0 ||
    state.options.installmentMethods.length > 0;

  const hasActiveTransfer = Boolean(state.activeDva || state.activeCrypto);

  const ctaLabel = state.activeDva
    ? 'Bank Account Ready Above'
    : state.activeCrypto
      ? 'Crypto Address Ready Above'
      : state.selectedMethod === 'oxygen'
        ? 'Continue with Oxygen'
        : state.selectedMethod === 'credit_direct'
          ? 'Continue with Credit Direct'
          : state.selectedMethod === 'bank_transfer'
            ? 'Get Bank Transfer Account'
            : `Pay ${amountText} Now`;

  return (
    <main className="min-h-screen bg-store-secondary py-10 px-4">
      <div className="mx-auto grid max-w-5xl grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <PayForMeOrderSummaryCard data={data} />
        </div>

        <div className="lg:col-span-7">
          <section
            aria-label="Complete payment"
            className="rounded-3xl border border-store-border bg-store-background p-6 shadow-sm"
          >
            {data.is_paid ? (
              <div className="py-10 text-center space-y-3">
                <CheckCircle2
                  className="mx-auto size-12 text-emerald-600"
                  aria-hidden="true"
                />
                <h2 className="text-2xl font-bold text-store-background-text">
                  Payment Completed
                </h2>
                <p className="mx-auto max-w-md text-sm text-store-background-text/70">
                  Thank you! Order <strong>#{data.order_number}</strong> for{' '}
                  {data.requester_display_name} has been paid and{' '}
                  {data.merchant.business_name} is now processing it.
                </p>
              </div>
            ) : data.is_cancelled ? (
              <div className="py-10 text-center space-y-3">
                <AlertCircle
                  className="mx-auto size-12 text-amber-600"
                  aria-hidden="true"
                />
                <h2 className="text-xl font-bold text-store-background-text">
                  Order Cancelled
                </h2>
                <p className="text-sm text-store-background-text/70">
                  This order has been cancelled and no longer requires payment.
                </p>
              </div>
            ) : data.is_expired && hasActiveTransfer ? (
              <div className="space-y-4">
                <p className="text-sm text-store-background-text/75">
                  This share link has expired for new attempts, but your issued
                  transfer details remain active until confirmed.
                </p>
                <PayForMeTransferDetails
                  activeDva={state.activeDva}
                  activeCrypto={state.activeCrypto}
                  amountText={amountText}
                  merchantName={data.merchant.business_name}
                  copiedField={state.copiedField}
                  onCopyText={state.copyText}
                  pollingPaused={state.pollingPaused}
                  onCheckStatus={state.resumeStatusCheck}
                />
              </div>
            ) : data.is_expired &&
              (state.verifyingStatus === 'verifying' ||
                data.payment_status === 'bnpl_pending') ? (
              <div role="status" className="py-10 text-center space-y-3">
                <Loader2
                  className="mx-auto size-10 animate-spin text-store-primary"
                  aria-hidden="true"
                />
                <h2 className="text-xl font-bold text-store-background-text">
                  Confirming Your Payment
                </h2>
                <p className="text-sm text-store-background-text/70">
                  Checking the status of your submitted payment. Please keep
                  this page open for a moment.
                </p>
              </div>
            ) : data.is_expired && !data.oxygen_claimed_by_me ? (
              <div className="py-10 text-center space-y-3">
                <AlertCircle
                  className="mx-auto size-12 text-amber-600"
                  aria-hidden="true"
                />
                <h2 className="text-xl font-bold text-store-background-text">
                  Payment Link Expired
                </h2>
                <p className="text-sm text-store-background-text/70">
                  This link has expired. Ask {data.requester_display_name} to
                  create a new Pay for Me request.
                </p>
                {state.errorMessage && (
                  <p
                    role="alert"
                    className="mx-auto max-w-md rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
                  >
                    {state.errorMessage}
                  </p>
                )}
              </div>
            ) : (
              <form onSubmit={state.submitPayment} className="space-y-6">
                <div>
                  <h2 className="text-xl font-bold text-store-background-text">
                    Choose How to Pay
                  </h2>
                  <p className="mt-1 text-sm text-store-background-text/65">
                    Pay the full amount now or split it into monthly
                    installments.
                  </p>
                </div>

                {(state.verifyingStatus === 'verifying' ||
                  data.payment_status === 'bnpl_pending') && (
                  <div
                    role="status"
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-store-primary/30 bg-store-primary/5 px-4 py-3 text-sm text-store-background-text"
                  >
                    <div className="flex items-center gap-3">
                      {!state.pollingPaused && (
                        <Loader2
                          className="size-4 shrink-0 animate-spin text-store-primary"
                          aria-hidden="true"
                        />
                      )}
                      <span>
                        {data.payment_status === 'bnpl_pending'
                          ? `Confirming your ${data.oxygen_claimed || data.payment_method === 'oxygen' ? 'Oxygen' : 'Credit Direct'} application… this page updates automatically once approved.`
                          : 'Confirming your payment with the provider… this page will update automatically.'}
                      </span>
                    </div>
                    {data.payment_status === 'bnpl_pending' && (
                      <button
                        type="button"
                        onClick={state.resumeStatusCheck}
                        className="rounded-lg border border-store-primary/30 bg-store-background px-2.5 py-1 text-xs font-semibold text-store-primary hover:bg-store-primary/5"
                      >
                        {state.pollingPaused
                          ? 'Resume status check'
                          : 'Check status now'}
                      </button>
                    )}
                  </div>
                )}

                <PayForMePaymentPanels
                  data={data}
                  options={state.options}
                  schedule={state.schedule}
                  selectedMethod={state.selectedMethod}
                  onSelectSchedule={state.selectSchedule}
                  onSelectMethod={state.selectMethod}
                  cryptoCurrency={state.cryptoCurrency}
                  cryptoChain={state.cryptoChain}
                  onChangeCryptoCurrency={state.setCryptoCurrency}
                  onChangeCryptoChain={state.setCryptoChain}
                  activeDva={state.activeDva}
                  activeCrypto={state.activeCrypto}
                  copiedField={state.copiedField}
                  onCopyText={state.copyText}
                  pollingPaused={state.pollingPaused}
                  onCheckStatus={state.resumeStatusCheck}
                  showOxygenSignIn={state.showOxygenSignIn}
                  onOxygenSignedIn={() => {
                    state.setShowOxygenSignIn(false);
                    void state.claimOxygenOrder();
                  }}
                  amountText={amountText}
                />

                {hasAnyMethod && state.selectedMethod !== 'oxygen' && (
                  <div className="space-y-3 border-t border-store-border pt-5">
                    <p className="text-xs font-semibold uppercase tracking-wider text-store-background-text/55">
                      Your Details (for payment receipt)
                    </p>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="block text-xs font-semibold text-store-background-text">
                        Your Full Name
                        <input
                          type="text"
                          required
                          value={state.payerName}
                          onChange={(e) => state.setPayerName(e.target.value)}
                          placeholder="e.g. Tunde Balogun"
                          className="mt-1 w-full rounded-xl border border-store-border bg-store-background px-3 py-2.5 text-sm text-store-background-text focus:border-store-primary focus:outline-none focus:ring-2 focus:ring-store-primary/20"
                        />
                      </label>
                      <label className="block text-xs font-semibold text-store-background-text">
                        Phone Number
                        <input
                          type="tel"
                          required
                          value={state.payerPhone}
                          onChange={(e) => state.setPayerPhone(e.target.value)}
                          placeholder="e.g. 08012345678"
                          className="mt-1 w-full rounded-xl border border-store-border bg-store-background px-3 py-2.5 text-sm text-store-background-text focus:border-store-primary focus:outline-none focus:ring-2 focus:ring-store-primary/20"
                        />
                      </label>
                    </div>
                    <label className="block text-xs font-semibold text-store-background-text">
                      Email Address
                      <input
                        type="email"
                        required
                        value={state.payerEmail}
                        onChange={(e) => state.setPayerEmail(e.target.value)}
                        placeholder="you@example.com"
                        className="mt-1 w-full rounded-xl border border-store-border bg-store-background px-3 py-2.5 text-sm text-store-background-text focus:border-store-primary focus:outline-none focus:ring-2 focus:ring-store-primary/20"
                      />
                    </label>
                  </div>
                )}

                {state.errorMessage && (
                  <div
                    role="alert"
                    className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
                  >
                    {state.errorMessage}
                  </div>
                )}

                {hasAnyMethod && !state.showOxygenSignIn && (
                  <button
                    type="submit"
                    disabled={
                      state.isSubmitting ||
                      state.verifyingStatus === 'verifying' ||
                      !state.selectedMethod ||
                      hasActiveTransfer
                    }
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-store-primary px-6 py-4 text-base font-bold text-store-primary-text shadow-sm transition-all hover:bg-store-primary/90 disabled:cursor-not-allowed disabled:opacity-60 active:scale-[0.99]"
                  >
                    {state.isSubmitting ? (
                      <>
                        <Loader2
                          className="size-5 animate-spin"
                          aria-hidden="true"
                        />
                        Processing…
                      </>
                    ) : state.verifyingStatus === 'verifying' ? (
                      <>
                        <Loader2
                          className="size-5 animate-spin"
                          aria-hidden="true"
                        />
                        Confirming payment…
                      </>
                    ) : (
                      <>
                        <Lock className="size-4" aria-hidden="true" />
                        {ctaLabel}
                      </>
                    )}
                  </button>
                )}
              </form>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
