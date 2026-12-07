'use client';

import {
  Banknote,
  CalendarDays,
  CreditCard,
  Landmark,
  Wallet,
} from 'lucide-react';
import Image from 'next/image';
import creditDirectLogo from '@/../public/partners/credit-direct-filled.png';
import oxygenLogo from '@/../public/partners/oxygen-x-filled.png';
import { OxygenSignIn } from '@/components/payments/oxygen/OxygenSignIn';
import type { PayForMeRequestPayload } from '@/lib/payments/pay-for-me-request';
import { MethodRow, ScheduleTile } from './PayForMeMethodRow';
import {
  type ActiveCryptoState,
  type ActiveDvaState,
  PayForMeTransferDetails,
} from './PayForMeTransferDetails';
import type {
  PayForMeAvailableOptions,
  PayForMeMethod,
  PayForMeSchedule,
} from './pay-for-me-options';

interface PayForMePaymentPanelsProps {
  data: PayForMeRequestPayload;
  options: PayForMeAvailableOptions;
  schedule: PayForMeSchedule;
  selectedMethod: PayForMeMethod | '';
  onSelectSchedule: (next: PayForMeSchedule) => void;
  onSelectMethod: (next: PayForMeMethod) => void;
  cryptoCurrency: 'USDT' | 'USDC';
  cryptoChain: 'TRX' | 'ETH' | 'MATIC' | 'AVAXC';
  onChangeCryptoCurrency: (v: 'USDT' | 'USDC') => void;
  onChangeCryptoChain: (v: 'TRX' | 'ETH' | 'MATIC' | 'AVAXC') => void;
  activeDva: ActiveDvaState | null;
  activeCrypto: ActiveCryptoState | null;
  copiedField: string | null;
  onCopyText: (label: string, value: string) => void;
  pollingPaused?: boolean;
  onCheckStatus?: () => void;
  showOxygenSignIn: boolean;
  onOxygenSignedIn: () => void;
  amountText: string;
}

export function PayForMePaymentPanels(props: PayForMePaymentPanelsProps) {
  const { data, options, schedule, selectedMethod, amountText } = props;
  const hasFull = options.fullMethods.length > 0;
  const hasInstallments = options.installmentMethods.length > 0;
  const chainsForCurrency =
    props.cryptoCurrency === 'USDT'
      ? (['TRX', 'ETH', 'MATIC'] as const)
      : (['ETH', 'MATIC', 'AVAXC'] as const);

  if (!hasFull && !hasInstallments) {
    const creditDirectInProgress =
      data.payment_method === 'credit_direct' ||
      data.payment_status === 'bnpl_pending';
    return (
      <div
        role="status"
        className="rounded-2xl border border-store-border bg-store-secondary p-4 text-sm text-store-background-text/80"
      >
        {creditDirectInProgress
          ? 'A Credit Direct installment application is already in progress for this order.'
          : options.oxygenBlockedReason ||
            'No online payment methods are currently available for this request.'}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div
        role="radiogroup"
        aria-label="Choose payment option"
        className="grid grid-cols-1 gap-3 sm:grid-cols-2"
      >
        {hasFull && (
          <ScheduleTile
            selected={schedule === 'full'}
            onSelect={() => props.onSelectSchedule('full')}
            title="Pay in Full"
            subtitle={`Pay ${amountText} now via card, bank transfer, or crypto`}
            icon={
              <Banknote
                className="size-4 text-store-primary"
                aria-hidden="true"
              />
            }
          />
        )}
        {hasInstallments && (
          <ScheduleTile
            selected={schedule === 'installments'}
            onSelect={() => props.onSelectSchedule('installments')}
            title="Pay in Installments"
            subtitle="Spread payments monthly with Credit Direct or Oxygen"
            icon={
              <CalendarDays
                className="size-4 text-store-primary"
                aria-hidden="true"
              />
            }
          />
        )}
      </div>

      {schedule === 'full' && hasFull && (
        <div className="space-y-2.5">
          <p className="text-xs font-semibold uppercase tracking-wider text-store-background-text/55">
            Select how you&apos;d like to pay in full
          </p>
          <div className="grid grid-cols-1 gap-2.5">
            {options.fullMethods.includes('paystack') && (
              <MethodRow
                selected={selectedMethod === 'paystack'}
                onSelect={() => props.onSelectMethod('paystack')}
                title="Pay with Card"
                subtitle="Visa, Mastercard, Verve, Apple Pay & Google Pay via Paystack"
                badge="Popular"
                icon={<CreditCard className="size-5 text-store-primary" />}
              />
            )}
            {options.fullMethods.includes('bank_transfer') && (
              <MethodRow
                selected={selectedMethod === 'bank_transfer'}
                onSelect={() => props.onSelectMethod('bank_transfer')}
                title="Pay with Bank Transfer"
                subtitle="Dedicated virtual account · Automatic confirmation"
                badge="Automatic"
                icon={<Landmark className="size-5 text-store-primary" />}
              />
            )}
            {options.fullMethods.includes('korapay') && (
              <MethodRow
                selected={selectedMethod === 'korapay'}
                onSelect={() => props.onSelectMethod('korapay')}
                title="Korapay"
                subtitle="Cards & international payments"
                icon={<CreditCard className="size-5 text-store-primary" />}
              />
            )}
            {options.fullMethods.includes('juicyway') && (
              <MethodRow
                selected={selectedMethod === 'juicyway'}
                onSelect={() => props.onSelectMethod('juicyway')}
                title="Pay with Crypto"
                subtitle="USDT or USDC stablecoin transfer"
                icon={<Wallet className="size-5 text-store-primary" />}
              />
            )}
          </div>

          {selectedMethod === 'juicyway' && !props.activeCrypto && (
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-store-border bg-store-secondary p-3.5">
              <label className="text-xs font-semibold text-store-background-text">
                Stablecoin
                <select
                  value={props.cryptoCurrency}
                  onChange={(e) => {
                    const next = e.target.value as 'USDT' | 'USDC';
                    props.onChangeCryptoCurrency(next);
                    props.onChangeCryptoChain(next === 'USDT' ? 'TRX' : 'ETH');
                  }}
                  className="mt-1 w-full rounded-lg border border-store-border bg-store-background px-2.5 py-2 text-sm"
                >
                  <option value="USDT">USDT</option>
                  <option value="USDC">USDC</option>
                </select>
              </label>
              <label className="text-xs font-semibold text-store-background-text">
                Network
                <select
                  value={props.cryptoChain}
                  onChange={(e) =>
                    props.onChangeCryptoChain(
                      e.target.value as 'TRX' | 'ETH' | 'MATIC' | 'AVAXC'
                    )
                  }
                  className="mt-1 w-full rounded-lg border border-store-border bg-store-background px-2.5 py-2 text-sm"
                >
                  {chainsForCurrency.map((chain) => (
                    <option key={chain} value={chain}>
                      {chain}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
        </div>
      )}

      {schedule === 'installments' && hasInstallments && (
        <div className="space-y-2.5">
          <p className="text-xs font-semibold uppercase tracking-wider text-store-background-text/55">
            Choose an installment provider
          </p>
          <div className="grid grid-cols-1 gap-2.5">
            {options.installmentMethods.includes('oxygen') && (
              <MethodRow
                selected={selectedMethod === 'oxygen'}
                onSelect={() => props.onSelectMethod('oxygen')}
                title="Oxygen"
                subtitle="Flexible monthly financing · Sign in with email code to apply"
                icon={
                  <Image
                    src={oxygenLogo}
                    alt="Oxygen"
                    width={32}
                    height={32}
                    className="size-8 rounded-lg object-contain"
                  />
                }
              />
            )}
            {options.installmentMethods.includes('credit_direct') && (
              <MethodRow
                selected={selectedMethod === 'credit_direct'}
                onSelect={() => props.onSelectMethod('credit_direct')}
                title="Credit Direct"
                subtitle="Salary Earners & Business Owners · Instant approval popup"
                icon={
                  <Image
                    src={creditDirectLogo}
                    alt="Credit Direct"
                    width={32}
                    height={32}
                    className="size-8 rounded-lg object-contain"
                  />
                }
              />
            )}
          </div>
          {options.oxygenBlockedReason && (
            <p className="text-xs text-store-background-text/60">
              {options.oxygenBlockedReason}
            </p>
          )}
        </div>
      )}

      {props.showOxygenSignIn && (
        <div className="rounded-2xl border border-store-border bg-store-secondary p-4">
          <OxygenSignIn
            merchantSlug={data.merchant.slug}
            onSignedIn={props.onOxygenSignedIn}
          />
        </div>
      )}

      <PayForMeTransferDetails
        activeDva={props.activeDva}
        activeCrypto={props.activeCrypto}
        amountText={amountText}
        merchantName={data.merchant.business_name}
        copiedField={props.copiedField}
        onCopyText={props.onCopyText}
        pollingPaused={props.pollingPaused}
        onCheckStatus={props.onCheckStatus}
      />
    </div>
  );
}
