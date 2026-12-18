'use client';

import {
  isOxygenBankLinkingPending,
  isOxygenBankStatementAwaitingConfirmation,
  oxygenNeedsDifferentBank,
} from '@baci/shared/oxygen';
import { Camera, CloudSun } from 'lucide-react';
import { useContext, useEffect, useState } from 'react';
import { oxygenEligibilityPrerequisites } from '@/lib/payments/oxygen/eligibility-prerequisites';
import type { OxygenRuntimeSnapshot } from '@/schemas/oxygen-runtime-view';
import { OxygenEligibilityUnavailable } from './OxygenEligibilityUnavailable';
import { OxygenLoadingButton } from './OxygenLoadingButton';
import {
  OxygenSelfieConfirmedContext,
  OxygenSelfieRenewalContext,
} from './OxygenPaymentSurfaceContext';
import { OxygenSelfieButton } from './OxygenSelfieButton';
import { OxygenVerificationActivity } from './OxygenVerificationActivity';
import type { SubmitOxygenForm } from './OxygenVerificationForms';
import { pendingReadRecovery } from './oxygen-read-recovery';
import { oxygenVerificationDescription } from './oxygen-verification-description';
import { oxygenVerificationHeading } from './oxygen-verification-heading';
import { useOxygenGuidedVerificationPolling } from './use-oxygen-guided-verification-polling';
import { useOxygenSelfieExpiration } from './use-oxygen-selfie-expiration';

type Props = {
  snapshot: OxygenRuntimeSnapshot;
  busy: boolean;
  error: string;
  submit: SubmitOxygenForm;
  enabled?: boolean;
  onChooseAnotherPaymentMethod?: () => void;
};

/** Only nonfinancial prerequisite checks run here. Customer decisions stay explicit. */
export function OxygenGuidedVerification({
  snapshot,
  busy,
  error,
  submit,
  enabled = true,
  onChooseAnotherPaymentMethod,
}: Props) {
  const state = snapshot.state;
  const hostedRenewal = useContext(OxygenSelfieRenewalContext);
  const selfieConfirmed =
    useContext(OxygenSelfieConfirmedContext) === snapshot.workflowId;
  const eligibilityFailed = state.eligibilityStatus === 'failed';
  const active = Boolean(
    enabled &&
      snapshot.executionEnabled &&
      snapshot.selfieBlock !== 'existing_bvn' &&
      state.validated &&
      !state.bookingReference &&
      ['eligibility_required', 'kyc_required'].includes(snapshot.stage)
  );
  const selfieRequired =
    snapshot.selfieBlock !== 'existing_bvn' &&
    state.kyc?.selfie_status === 'NOT_DONE' &&
    !selfieConfirmed;
  const { expiredSelfie, lastUsableSelfie } = useOxygenSelfieExpiration(
    state.selfieUrl,
    Boolean(active),
    selfieRequired
  );
  // Oxygen confirms the bank during eligibility; bank status cannot gate that check.
  const identityComplete = oxygenEligibilityPrerequisites(state);
  const ninRequired =
    identityComplete &&
    state.eligible === true &&
    state.kyc?.nin_status === 'NOT_DONE';
  const ninPending =
    identityComplete &&
    state.eligible === true &&
    state.kyc?.nin_status !== 'DONE';
  const bankPending = Boolean(
    identityComplete &&
      state.kyc?.nin_status === 'DONE' &&
      state.eligible === true &&
      state.eligibilityStatus === 'completed' &&
      state.kyc?.bank_status !== 'DONE'
  );
  const ninRetry = ninRequired && snapshot.ninAttemptStatus === 'safe_retry';
  const queuedNin = Boolean(
    active && pendingReadRecovery(snapshot) === 'validate_nin'
  );
  const { eligibilityAttempts, refreshKycAttempts, retrying, retryCheck } =
    useOxygenGuidedVerificationPolling({
      snapshot,
      active,
      busy,
      error,
      enabled,
      identityComplete,
      ninRequired,
      bankPending,
      selfieRequired,
      expiredSelfie,
      eligibilityFailed,
      lastUsableSelfie,
      selfieConfirmed,
      hostedRenewal,
      queuedNin,
      ninRetry,
      submit,
    });

  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (
      !(busy || retrying) ||
      !identityComplete ||
      state.eligible !== undefined
    )
      return;
    const timer = setTimeout(() => setSlow(true), 40000);
    return () => clearTimeout(timer);
  }, [busy, retrying, identityComplete, state.eligible]);
  if (!active || error) return null;
  const pendingEligibilityOnMount =
    identityComplete &&
    !state.eligible &&
    state.eligibilityStatus === 'pending' &&
    eligibilityAttempts === 0;
  const review =
    !busy &&
    !retrying &&
    (refreshKycAttempts >= 5 ||
      (identityComplete &&
        !state.eligible &&
        (eligibilityAttempts >= 3 || pendingEligibilityOnMount)));
  const differentBank =
    state.eligibilityStatus === 'failed' &&
    oxygenNeedsDifferentBank(state.eligibilityFailureExplanation);
  if (differentBank || state.eligible === false)
    return (
      <OxygenEligibilityUnavailable
        differentBank={differentBank}
        onChooseAnotherPaymentMethod={onChooseAnotherPaymentMethod}
      />
    );
  const selfie =
    selfieRequired && (!expiredSelfie || hostedRenewal) && state.selfieUrl;
  const retryStatus =
    ninRequired && snapshot.ninAttemptStatus !== 'first_attempt' && !ninRetry;
  const recoverable =
    !selfie &&
    (eligibilityFailed || review || ninRetry || retryStatus || queuedNin);
  const eligibilityProgress =
    state.eligibilityStatus === 'pending'
      ? state.eligibilityProgress
      : undefined;
  const bankStatementEmailPending = isOxygenBankLinkingPending({
    identityComplete,
    eligible: state.eligible,
    eligibilityStatus: state.eligibilityStatus,
    eligibilityProgress,
    bankStatus: state.kyc?.bank_status,
  });
  const bankStatementAwaitingConfirmation =
    isOxygenBankStatementAwaitingConfirmation({
      identityComplete,
      eligible: state.eligible,
      eligibilityStatus: state.eligibilityStatus,
      eligibilityProgress,
      bankStatus: state.kyc?.bank_status,
    });
  const checking = busy || retrying;

  return (
    <div className="mx-auto grid w-full max-w-md justify-items-center gap-5 py-6 text-center">
      {selfie ? (
        <span className="flex size-14 items-center justify-center rounded-2xl bg-sky-50 text-sky-600">
          <Camera className="size-6" aria-hidden="true" />
        </span>
      ) : recoverable && !busy && !retrying ? (
        <span className="flex size-16 items-center justify-center rounded-3xl bg-amber-50 text-amber-600">
          <CloudSun className="size-8" aria-hidden="true" />
        </span>
      ) : (
        <OxygenVerificationActivity />
      )}
      <div className="space-y-2" aria-live="polite">
        <h3 className="text-xl font-bold text-gray-900">
          {slow
            ? 'Oxygen is still checking your bank details…'
            : oxygenVerificationHeading({
                selfie: Boolean(selfie),
                selfieConfirmed,
                ninPending,
                retryStatus,
                bankPending,
                bankStatementEmailPending,
                review,
                checking,
                identityComplete,
                bvnDone: state.kyc?.bvn_status === 'DONE',
                eligibilityFailed,
                eligibilityProgress,
              })}
        </h3>
        <p className="text-sm leading-relaxed text-gray-500">
          {oxygenVerificationDescription({
            selfie: Boolean(selfie),
            queuedNin,
            retryStatus,
            ninPending,
            bankPending,
            checking,
            identityComplete,
            selfieConfirmed,
            bvnDone: state.kyc?.bvn_status === 'DONE',
            eligibilityFailed,
            bankUnconfirmed:
              state.kyc?.bank_status === 'NOT_DONE' &&
              state.eligible === undefined,
            eligibilityFailureReason: state.eligibilityFailureReason,
            eligibilityFailureExplanation: state.eligibilityFailureExplanation,
            bankStatementEmailPending,
            bankStatementAwaitingConfirmation,
            review,
          })}
        </p>
      </div>
      {selfie ? (
        <OxygenSelfieButton url={selfie} workflowId={snapshot.workflowId} />
      ) : recoverable && !checking ? (
        <OxygenLoadingButton
          type="button"
          loading={false}
          disabled={Boolean(snapshot.pending) && !queuedNin}
          pendingLabel="Checking your payment options…"
          onClick={() => void retryCheck()}
          className="w-full sm:w-auto sm:min-w-44"
        >
          {queuedNin
            ? 'Continue NIN check'
            : ninRetry
              ? 'Try NIN check again'
              : retryStatus || (review && !eligibilityFailed)
                ? 'Check for an update'
                : 'Try again'}
        </OxygenLoadingButton>
      ) : (
        <p role="status" className="sr-only">
          A moment while we check with Oxygen…
        </p>
      )}
      <p className="text-xs leading-relaxed text-gray-400">
        Your progress stays saved if you close this window.
      </p>
    </div>
  );
}
