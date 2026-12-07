'use client';

import { isOxygenBankLinkingPending } from '@baci/shared/oxygen';
import { Camera, CloudSun } from 'lucide-react';
import { useContext, useEffect, useRef, useState } from 'react';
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
import { useOxygenSelfieExpiration } from './use-oxygen-selfie-expiration';

type Props = {
  snapshot: OxygenRuntimeSnapshot;
  busy: boolean;
  error: string;
  submit: SubmitOxygenForm;
  enabled?: boolean;
  onChooseAnotherPaymentMethod?: () => void;
};

function attemptKeyFor(workflowId: string, key: string) {
  return `${workflowId}:${key}`;
}

function getAttemptCount(
  attempts: Map<string, number>,
  workflowId: string,
  key: string
) {
  return attempts.get(attemptKeyFor(workflowId, key)) ?? 0;
}

function setAttemptCount(
  attempts: Map<string, number>,
  workflowId: string,
  key: string,
  value: number
) {
  attempts.set(attemptKeyFor(workflowId, key), value);
}

function clearAttemptCount(
  attempts: Map<string, number>,
  workflowId: string,
  key: string
) {
  attempts.delete(attemptKeyFor(workflowId, key));
}

/** Only nonfinancial prerequisite checks run here. Customer decisions stay explicit. */
export function OxygenGuidedVerification({
  snapshot,
  busy,
  error,
  submit,
  enabled = true,
  onChooseAnotherPaymentMethod,
}: Props) {
  const attempts = useRef(new Map<string, number>());
  const prevSelfieStatus = useRef(new Map<string, string>());
  const wasEnabled = useRef(enabled);
  const [, setPollRevision] = useState(0);
  const state = snapshot.state;

  const [retrying, setRetrying] = useState(false);
  const retryLock = useRef(false);
  const hostedRenewal = useContext(OxygenSelfieRenewalContext);

  const selfieConfirmed =
    useContext(OxygenSelfieConfirmedContext) === snapshot.workflowId;
  const eligibilityFailed = state.eligibilityStatus === 'failed';
  const active =
    enabled &&
    snapshot.executionEnabled &&
    snapshot.selfieBlock !== 'existing_bvn' &&
    state.validated &&
    !state.bookingReference &&
    ['eligibility_required', 'kyc_required'].includes(snapshot.stage);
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

  useEffect(() => {
    const selfieStatus = state.kyc?.selfie_status;
    const priorSelfie = prevSelfieStatus.current.get(snapshot.workflowId);
    if (selfieStatus && priorSelfie !== selfieStatus) {
      if (selfieStatus === 'DONE' && priorSelfie !== undefined) {
        clearAttemptCount(
          attempts.current,
          snapshot.workflowId,
          'refresh_eligibility'
        );
        clearAttemptCount(attempts.current, snapshot.workflowId, 'refresh_kyc');
      }
      prevSelfieStatus.current.set(snapshot.workflowId, selfieStatus);
    }

    const reopened = !wasEnabled.current && enabled;
    wasEnabled.current = enabled;

    const existingEligibilityAttempts = getAttemptCount(
      attempts.current,
      snapshot.workflowId,
      'refresh_eligibility'
    );
    if (
      enabled &&
      identityComplete &&
      !state.eligible &&
      state.eligibilityStatus === 'pending' &&
      (existingEligibilityAttempts === 0 || reopened)
    ) {
      if (existingEligibilityAttempts < 3) {
        setAttemptCount(
          attempts.current,
          snapshot.workflowId,
          'refresh_eligibility',
          3
        );
        setPollRevision((revision) => revision + 1);
      }
      return;
    }

    if (
      !active ||
      busy ||
      retrying ||
      error ||
      snapshot.pending ||
      state.eligible === false ||
      eligibilityFailed ||
      (ninRequired &&
        snapshot.ninAttemptStatus !== 'first_attempt' &&
        snapshot.ninAttemptStatus !== 'blocked')
    )
      return;
    if (
      identityComplete &&
      !state.eligible &&
      getAttemptCount(
        attempts.current,
        snapshot.workflowId,
        'refresh_eligibility'
      ) >= 3
    )
      return;
    let action:
      | 'refresh_eligibility'
      | 'refresh_kyc'
      | 'selfie_link'
      | 'validate_nin';
    let delay = 0;
    // Expired replacements share a bound until a usable link is observed.
    const selfieAttempt = state.selfieUrl
      ? `selfie_link:expired:${lastUsableSelfie ?? ''}`
      : 'selfie_link:missing';
    if (!state.kyc) {
      action = 'refresh_kyc';
      delay = selfieConfirmed ? 20_000 : 0;
    } else if (
      selfieRequired &&
      (!state.selfieUrl || (expiredSelfie && !hostedRenewal)) &&
      !getAttemptCount(attempts.current, snapshot.workflowId, selfieAttempt)
    ) {
      action = 'selfie_link';
    } else if (
      identityComplete &&
      !state.eligible &&
      getAttemptCount(
        attempts.current,
        snapshot.workflowId,
        'refresh_eligibility'
      ) < 3
    ) {
      action = 'refresh_eligibility';
      delay = getAttemptCount(attempts.current, snapshot.workflowId, action)
        ? 20_000
        : 0;
    } else if (
      ninRequired &&
      snapshot.ninAttemptStatus === 'first_attempt' &&
      !getAttemptCount(attempts.current, snapshot.workflowId, 'validate_nin')
    ) {
      action = 'validate_nin';
    } else {
      action = 'refresh_kyc';
      delay =
        bankPending &&
        !getAttemptCount(
          attempts.current,
          snapshot.workflowId,
          'bank_confirmation'
        )
          ? 0
          : 20_000;
    }
    // Bound polling and never automatically repeat a failed or uncertain command.
    const attemptKey = action === 'selfie_link' ? selfieAttempt : action;
    if (
      getAttemptCount(attempts.current, snapshot.workflowId, attemptKey) >=
      (action === 'refresh_kyc' ? 5 : action === 'refresh_eligibility' ? 3 : 1)
    )
      return;
    const timer = window.setTimeout(() => {
      setAttemptCount(
        attempts.current,
        snapshot.workflowId,
        attemptKey,
        getAttemptCount(attempts.current, snapshot.workflowId, attemptKey) + 1
      );
      if (action === 'refresh_kyc' && bankPending)
        setAttemptCount(
          attempts.current,
          snapshot.workflowId,
          'bank_confirmation',
          1
        );
      void submit({ action });
    }, delay);
    return () => window.clearTimeout(timer);
  }, [
    active,
    ninRequired,
    busy,
    enabled,
    retrying,
    error,
    snapshot.pending,
    snapshot.workflowId,
    state,
    identityComplete,
    bankPending,
    selfieRequired,
    expiredSelfie,
    eligibilityFailed,
    snapshot.ninAttemptStatus,
    submit,
    hostedRenewal,
    lastUsableSelfie,
    selfieConfirmed,
  ]);

  if (!active || error) return null;
  const eligibilityAttempts = getAttemptCount(
    attempts.current,
    snapshot.workflowId,
    'refresh_eligibility'
  );
  const pendingEligibilityOnMount =
    identityComplete &&
    !state.eligible &&
    state.eligibilityStatus === 'pending' &&
    eligibilityAttempts === 0;
  const review =
    !busy &&
    !retrying &&
    (getAttemptCount(attempts.current, snapshot.workflowId, 'refresh_kyc') >=
      5 ||
      (identityComplete &&
        !state.eligible &&
        (eligibilityAttempts >= 3 || pendingEligibilityOnMount)));
  if (state.eligible === false)
    return (
      <OxygenEligibilityUnavailable
        onChooseAnotherPaymentMethod={onChooseAnotherPaymentMethod}
      />
    );
  const selfie =
    selfieRequired && (!expiredSelfie || hostedRenewal) && state.selfieUrl;
  const ninRetry = ninRequired && snapshot.ninAttemptStatus === 'safe_retry';
  const queuedNin = active && pendingReadRecovery(snapshot) === 'validate_nin';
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
  const checking = busy || retrying;
  async function retryCheck() {
    if (busy || retryLock.current || (snapshot.pending && !queuedNin)) return;
    retryLock.current = true;
    setRetrying(true);
    const action =
      ninRetry || queuedNin
        ? 'validate_nin'
        : identityComplete && !state.eligible
          ? 'refresh_eligibility'
          : 'refresh_kyc';
    const limit =
      action === 'refresh_kyc' ? 5 : action === 'refresh_eligibility' ? 3 : 1;
    setAttemptCount(attempts.current, snapshot.workflowId, action, limit);
    try {
      await submit({ action });
    } finally {
      retryLock.current = false;
      setRetrying(false);
    }
  }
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
          {oxygenVerificationHeading({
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
            eligibilityFailureReason: state.eligibilityFailureReason,
            bankStatementEmailPending,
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
