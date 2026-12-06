'use client';

import { Check, Copy, Loader2, RefreshCw } from 'lucide-react';

export interface ActiveDvaState {
  bank_name: string | null;
  account_number: string;
  account_name: string | null;
  expires_at?: string | null;
}

export interface ActiveCryptoState {
  address: string;
  chain: string;
  currency: string;
  crypto_amount: string;
  confirmation_time: string;
  reference: string;
}

interface PayForMeTransferDetailsProps {
  activeDva: ActiveDvaState | null;
  activeCrypto: ActiveCryptoState | null;
  amountText: string;
  merchantName: string;
  copiedField: string | null;
  onCopyText: (label: string, value: string) => void;
  pollingPaused?: boolean;
  onCheckStatus?: () => void;
}

export function PayForMeTransferDetails({
  activeDva,
  activeCrypto,
  amountText,
  merchantName,
  copiedField,
  onCopyText,
  pollingPaused = false,
  onCheckStatus,
}: PayForMeTransferDetailsProps) {
  return (
    <>
      {activeDva && (
        <section
          aria-label="Bank transfer details"
          className="rounded-2xl border border-store-primary/30 bg-store-secondary p-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-bold text-store-background-text">
              Transfer {amountText} to this account
            </p>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-store-primary">
              {pollingPaused ? (
                'Auto-check paused'
              ) : (
                <>
                  <Loader2
                    className="size-3.5 animate-spin"
                    aria-hidden="true"
                  />
                  Waiting for transfer…
                </>
              )}
            </span>
          </div>
          <dl className="space-y-1.5 rounded-xl border border-store-border bg-store-background p-3 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-store-background-text/60">Bank</dt>
              <dd className="font-semibold text-store-background-text">
                {activeDva.bank_name || 'Wema Bank'}
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-store-background-text/60">Account Name</dt>
              <dd className="font-semibold text-store-background-text">
                {activeDva.account_name || merchantName}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-store-background-text/60">Account Number</dt>
              <dd className="flex items-center gap-2 font-mono font-bold text-store-background-text">
                {activeDva.account_number}
                <button
                  type="button"
                  onClick={() => onCopyText('dva', activeDva.account_number)}
                  className="inline-flex items-center gap-1 rounded-md bg-store-primary/10 px-2 py-1 text-xs font-semibold text-store-primary"
                >
                  {copiedField === 'dva' ? (
                    <Check className="size-3.5" />
                  ) : (
                    <Copy className="size-3.5" />
                  )}
                  {copiedField === 'dva' ? 'Copied' : 'Copy'}
                </button>
              </dd>
            </div>
          </dl>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-store-background-text/60">
              Payment confirms automatically as soon as your transfer arrives.
            </p>
            {onCheckStatus && (
              <button
                type="button"
                onClick={onCheckStatus}
                className="inline-flex items-center gap-1.5 rounded-lg border border-store-primary/30 bg-store-background px-2.5 py-1 text-xs font-semibold text-store-primary hover:bg-store-primary/5"
              >
                <RefreshCw className="size-3" aria-hidden="true" />
                {pollingPaused ? 'Resume status check' : 'Check status now'}
              </button>
            )}
          </div>
        </section>
      )}

      {activeCrypto && (
        <section
          aria-label="Crypto payment details"
          className="rounded-2xl border border-store-primary/30 bg-store-secondary p-4 space-y-3"
        >
          <p className="text-sm font-bold text-store-background-text">
            Send {activeCrypto.crypto_amount} {activeCrypto.currency} (
            {activeCrypto.chain})
          </p>
          <div className="flex items-center justify-between gap-2 rounded-xl border border-store-border bg-store-background p-3">
            <code className="break-all text-xs text-store-background-text">
              {activeCrypto.address || 'Generating wallet address…'}
            </code>
            {activeCrypto.address && (
              <button
                type="button"
                onClick={() => onCopyText('crypto', activeCrypto.address)}
                className="shrink-0 inline-flex items-center gap-1 rounded-md bg-store-primary/10 px-2.5 py-1.5 text-xs font-semibold text-store-primary"
              >
                {copiedField === 'crypto' ? (
                  <Check className="size-3.5" />
                ) : (
                  <Copy className="size-3.5" />
                )}
                {copiedField === 'crypto' ? 'Copied' : 'Copy'}
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-store-background-text/60">
              Estimated confirmation: {activeCrypto.confirmation_time}. This
              page updates automatically once confirmed.
            </p>
            {onCheckStatus && (
              <button
                type="button"
                onClick={onCheckStatus}
                className="inline-flex items-center gap-1.5 rounded-lg border border-store-primary/30 bg-store-background px-2.5 py-1 text-xs font-semibold text-store-primary hover:bg-store-primary/5"
              >
                <RefreshCw className="size-3" aria-hidden="true" />
                {pollingPaused ? 'Resume status check' : 'Check status now'}
              </button>
            )}
          </div>
        </section>
      )}
    </>
  );
}
