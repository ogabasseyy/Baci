'use client';
import { useRef, useState } from 'react';
import {
  oxygenActiveLoanMessage,
  oxygenStatementRequiredMessage,
} from '@/lib/payments/oxygen/booking-rejection';
import { oxygenExistingBvnMessage } from '@/lib/payments/oxygen/existing-bvn';
import { oxygenPaymentOriginMessage } from '@/lib/payments/oxygen/payment-origin-error';
import { oxygenStatementLinkSentMessage } from '@/lib/payments/oxygen/statement-linking';
import type { OxygenRuntimeAction } from '@/schemas/oxygen-runtime';
import { oxygenCheckFailureTitle } from './oxygen-check-failure-title';
import { oxygenButtonClass as button } from './oxygen-checkout-styles';
import { oxygenRateLimitMessage } from './use-oxygen-provider';

type Props = {
  activeLoan: boolean;
  existingBvn?: boolean;
  action?: OxygenRuntimeAction['action'] | null;
  retryBreakdown?: boolean;
  retryNin?: boolean;
  retryEligibility?: boolean;
  retrySelfie?: boolean;
  providerRejected?: boolean;
  error: string;
  validated?: boolean;
  stage?: string;
  merchantSlug?: string;
  busy: boolean;
  refresh: () => Promise<unknown>;
  onChooseAnotherPaymentMethod?: () => void;
};

/** Static customer recovery copy; provider diagnostic bodies remain private. */
export function OxygenApplicationError({
  activeLoan,
  existingBvn = false,
  action,
  retryBreakdown = false,
  retryNin = false,
  retryEligibility = false,
  retrySelfie = false,
  providerRejected = false,
  error,
  validated,
  stage,
  merchantSlug,
  busy,
  refresh,
  onChooseAnotherPaymentMethod,
}: Props) {
  const [retrying, setRetrying] = useState(false);
  const paymentOriginBlocked = error === oxygenPaymentOriginMessage;
  const statementLinkSent = error === oxygenStatementLinkSentMessage;
  const existingBvnBlocked = existingBvn || error === oxygenExistingBvnMessage;
  const locked = useRef(false);
  async function retry() {
    if (busy || locked.current) return;
    locked.current = true;
    setRetrying(true);
    try {
      await refresh();
    } catch {
      // Keep the saved recovery screen available; never retry automatically.
    } finally {
      locked.current = false;
      setRetrying(false);
    }
  }
  return (
    <div className="mx-auto grid max-w-md gap-4 rounded-2xl bg-gray-50 p-6 text-center">
      {(validated || activeLoan || existingBvnBlocked) && (
        <h3 className="text-xl font-bold text-gray-900">
          {existingBvnBlocked
            ? 'Verification can’t be completed here'
            : activeLoan
              ? 'You already have an active Oxygen loan'
              : statementLinkSent
                ? 'Check your email from Oxygen'
                : retryEligibility
                  ? 'We couldn’t finish checking your payment options'
                  : stage === 'plan_required'
                    ? 'We couldn’t prepare your payment plan'
                    : oxygenCheckFailureTitle(action)}
        </h3>
      )}
      <p role="alert" className="text-sm leading-relaxed text-gray-600">
        {existingBvnBlocked
          ? oxygenExistingBvnMessage
          : activeLoan
            ? oxygenActiveLoanMessage
            : paymentOriginBlocked ||
                providerRejected ||
                error === oxygenRateLimitMessage ||
                error === oxygenStatementRequiredMessage ||
                statementLinkSent
              ? error
              : retryEligibility
                ? 'Oxygen is taking longer than expected. Your details and verification are saved. Try again to continue.'
                : 'We couldn’t complete this step right now. Your progress is saved.'}
      </p>
      {existingBvnBlocked || activeLoan || paymentOriginBlocked ? (
        <div className="grid gap-2">
          {onChooseAnotherPaymentMethod && !paymentOriginBlocked && (
            <button
              className={button}
              type="button"
              onClick={onChooseAnotherPaymentMethod}
            >
              Choose another payment method
            </button>
          )}
          {merchantSlug ? (
            <a className={button} href={`/${merchantSlug}/contact`}>
              Contact support
            </a>
          ) : null}
        </div>
      ) : (
        <button
          className={button}
          type="button"
          disabled={busy || retrying}
          aria-busy={busy || retrying}
          onClick={() => void retry()}
        >
          {retrySelfie
            ? 'Try selfie verification again'
            : retryNin
              ? 'Try NIN check again'
              : retryEligibility
                ? busy || retrying
                  ? 'Checking your payment options…'
                  : statementLinkSent
                    ? 'Check payment options again'
                    : 'Try again'
                : retryBreakdown
                  ? 'Retry payment breakdown'
                  : 'Check for an update'}
        </button>
      )}
    </div>
  );
}
