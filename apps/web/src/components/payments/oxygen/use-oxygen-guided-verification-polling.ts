'use client';

import { useEffect, useRef, useState } from 'react';
import type { OxygenRuntimeSnapshot } from '@/schemas/oxygen-runtime-view';
import type { SubmitOxygenForm } from './OxygenVerificationForms';

interface WorkflowAttemptState {
  workflowId: string;
  counts: Map<string, number>;
  selfieStatus?: string;
}

function syncWorkflowAttemptState(
  stateRef: { current: WorkflowAttemptState },
  workflowId: string
): WorkflowAttemptState {
  if (stateRef.current.workflowId !== workflowId) {
    stateRef.current = {
      workflowId,
      counts: new Map<string, number>(),
      selfieStatus: undefined,
    };
  }
  return stateRef.current;
}

function getAttemptCount(state: WorkflowAttemptState, key: string) {
  return state.counts.get(key) ?? 0;
}

function setAttemptCount(
  state: WorkflowAttemptState,
  key: string,
  value: number
) {
  state.counts.set(key, value);
}

interface UseOxygenGuidedVerificationPollingParams {
  snapshot: OxygenRuntimeSnapshot;
  active: boolean;
  busy: boolean;
  error: string;
  enabled: boolean;
  identityComplete: boolean;
  ninRequired: boolean;
  bankPending: boolean;
  selfieRequired: boolean;
  expiredSelfie: boolean;
  eligibilityFailed: boolean;
  lastUsableSelfie: string | null | undefined;
  selfieConfirmed: boolean;
  hostedRenewal: unknown;
  queuedNin: boolean;
  ninRetry: boolean;
  submit: SubmitOxygenForm;
}

/** Coordinates bounded KYC/eligibility polling and manual retries scoped to the active workflowId. */
export function useOxygenGuidedVerificationPolling({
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
}: UseOxygenGuidedVerificationPollingParams) {
  const attemptState = useRef<WorkflowAttemptState>({
    workflowId: snapshot.workflowId,
    counts: new Map<string, number>(),
  });
  const currentAttemptState = syncWorkflowAttemptState(
    attemptState,
    snapshot.workflowId
  );
  const wasEnabled = useRef(enabled);
  const [, setPollRevision] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const retryLock = useRef(false);
  const state = snapshot.state;

  useEffect(() => {
    const tracker = syncWorkflowAttemptState(attemptState, snapshot.workflowId);
    const selfieStatus = state.kyc?.selfie_status;
    if (selfieStatus && tracker.selfieStatus !== selfieStatus) {
      if (selfieStatus === 'DONE' && tracker.selfieStatus !== undefined) {
        tracker.counts.delete('refresh_eligibility');
        tracker.counts.delete('refresh_kyc');
      }
      tracker.selfieStatus = selfieStatus;
    }

    const reopened = !wasEnabled.current && enabled;
    wasEnabled.current = enabled;

    const existingEligibilityAttempts = getAttemptCount(
      tracker,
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
        setAttemptCount(tracker, 'refresh_eligibility', 3);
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
      getAttemptCount(tracker, 'refresh_eligibility') >= 3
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
      !getAttemptCount(tracker, selfieAttempt)
    ) {
      action = 'selfie_link';
    } else if (
      identityComplete &&
      !state.eligible &&
      getAttemptCount(tracker, 'refresh_eligibility') < 3
    ) {
      action = 'refresh_eligibility';
      delay = getAttemptCount(tracker, action) ? 20_000 : 0;
    } else if (
      ninRequired &&
      snapshot.ninAttemptStatus === 'first_attempt' &&
      !getAttemptCount(tracker, 'validate_nin')
    ) {
      action = 'validate_nin';
    } else {
      action = 'refresh_kyc';
      delay =
        bankPending && !getAttemptCount(tracker, 'bank_confirmation')
          ? 0
          : 20_000;
    }
    // Bound polling and never automatically repeat a failed or uncertain command.
    const attemptKey = action === 'selfie_link' ? selfieAttempt : action;
    if (
      getAttemptCount(tracker, attemptKey) >=
      (action === 'refresh_kyc' ? 5 : action === 'refresh_eligibility' ? 3 : 1)
    )
      return;
    const timer = window.setTimeout(() => {
      setAttemptCount(
        tracker,
        attemptKey,
        getAttemptCount(tracker, attemptKey) + 1
      );
      if (action === 'refresh_kyc' && bankPending)
        setAttemptCount(tracker, 'bank_confirmation', 1);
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
    setAttemptCount(
      syncWorkflowAttemptState(attemptState, snapshot.workflowId),
      action,
      limit
    );
    try {
      await submit({ action });
    } finally {
      retryLock.current = false;
      setRetrying(false);
    }
  }

  return {
    eligibilityAttempts: getAttemptCount(
      currentAttemptState,
      'refresh_eligibility'
    ),
    refreshKycAttempts: getAttemptCount(currentAttemptState, 'refresh_kyc'),
    retrying,
    retryCheck,
  };
}
