'use client';

import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import type { PayForMeRequestPayload } from '@/lib/payments/pay-for-me-request';
import {
  type ActiveCryptoState,
  type ActiveDvaState,
  PayForMeTransferDetails,
} from './PayForMeTransferDetails';

interface PayForMeTerminalStateProps {
  data: PayForMeRequestPayload;
  amountText: string;
  activeDva: ActiveDvaState | null;
  activeCrypto: ActiveCryptoState | null;
  verifyingStatus: 'idle' | 'verifying' | 'failed';
  copiedField: string | null;
  pollingPaused: boolean;
  errorMessage: string | null;
  onCopyText: (label: string, value: string) => void;
  onCheckStatus: () => void;
}

export function PayForMeTerminalState({
  data,
  amountText,
  activeDva,
  activeCrypto,
  verifyingStatus,
  copiedField,
  pollingPaused,
  errorMessage,
  onCopyText,
  onCheckStatus,
}: PayForMeTerminalStateProps) {
  const hasActiveTransfer = Boolean(activeDva || activeCrypto);

  if (data.is_paid) {
    return (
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
    );
  }

  if (data.is_cancelled) {
    return (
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
    );
  }

  if (data.is_expired && hasActiveTransfer) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-store-background-text/75">
          This share link has expired for new attempts, but your issued transfer
          details remain active until confirmed.
        </p>
        <PayForMeTransferDetails
          activeDva={activeDva}
          activeCrypto={activeCrypto}
          amountText={amountText}
          merchantName={data.merchant.business_name}
          copiedField={copiedField}
          onCopyText={onCopyText}
          pollingPaused={pollingPaused}
          onCheckStatus={onCheckStatus}
        />
      </div>
    );
  }

  if (
    data.is_expired &&
    (verifyingStatus === 'verifying' || data.payment_status === 'bnpl_pending')
  ) {
    return (
      <div role="status" className="py-10 text-center space-y-3">
        <Loader2
          className="mx-auto size-10 animate-spin text-store-primary"
          aria-hidden="true"
        />
        <h2 className="text-xl font-bold text-store-background-text">
          Confirming Your Payment
        </h2>
        <p className="text-sm text-store-background-text/70">
          Checking the status of your submitted payment. Please keep this page
          open for a moment.
        </p>
      </div>
    );
  }

  if (data.is_expired && !data.oxygen_claimed_by_me) {
    return (
      <div className="py-10 text-center space-y-3">
        <AlertCircle
          className="mx-auto size-12 text-amber-600"
          aria-hidden="true"
        />
        <h2 className="text-xl font-bold text-store-background-text">
          Payment Link Expired
        </h2>
        <p className="text-sm text-store-background-text/70">
          This link has expired. Ask {data.requester_display_name} to create a
          new Pay for Me request.
        </p>
        {errorMessage && (
          <p
            role="alert"
            className="mx-auto max-w-md rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
          >
            {errorMessage}
          </p>
        )}
      </div>
    );
  }

  return null;
}
