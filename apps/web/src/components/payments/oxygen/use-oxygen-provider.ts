'use client';
import { useEffect, useRef, useState } from 'react';
import { oxygenExistingBvnMessage } from '@/lib/payments/oxygen/existing-bvn';
import { trackOxygenJourney } from '@/lib/payments/oxygen/journey-events';
import { OxygenPaymentOriginUnverifiedError } from '@/lib/payments/oxygen/payment-origin-error';
import type { OxygenRuntimeAction } from '@/schemas/oxygen-runtime';
import type { OxygenRuntimeSnapshot } from '@/schemas/oxygen-runtime-view';
import {
  dispatchOxygenWorkflowAction,
  type OxygenLastActionKey,
} from './dispatch-oxygen-workflow-action';
import { canReplaceQueuedAddress } from './oxygen-address-recovery';
import { mayRetryFailedSelfie } from './oxygen-failed-selfie-retry';
import { oxygenPendingActionBlocked } from './oxygen-pending-action-blocked';
import {
  decodeOxygenResponse as decode,
  OxygenInvalidOtpError,
  OxygenProviderRejectionError,
  SignInRequired,
} from './oxygen-provider-response';
import { oxygenSubmitErrorMessage } from './oxygen-submit-error-message';

export { oxygenRateLimitMessage } from './oxygen-provider-response';

import {
  fetchOxygenSnapshot,
  initializeOxygenWorkflow,
} from './oxygen-workflow-initialization';
import { rememberPhoneOtpSend } from './phone-otp-window';

type LastKey = OxygenLastActionKey;
export function useOxygenProvider(orderId: string) {
  const [snapshot, setSnapshot] = useState<OxygenRuntimeSnapshot | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [providerRejected, setProviderRejected] = useState(false);
  const [safeSelfieRetry, setSafeSelfieRetry] = useState(false);
  const [errorAction, setErrorAction] = useState<
    OxygenRuntimeAction['action'] | null
  >(null);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const alive = useRef(true);
  const generation = useRef(0);
  const locked = useRef<symbol | null>(null);
  const scope = useRef(0);
  const workflow = useRef('');
  const lastKey = useRef<LastKey | null>(null);
  async function read() {
    const token = ++generation.current;
    let id = workflow.current;
    if (!id) {
      id = await initializeOxygenWorkflow(orderId, decode);
      if (!alive.current || token !== generation.current) return null;
      workflow.current = id;
    }
    const result = await fetchOxygenSnapshot(id, decode);
    if (!alive.current || token !== generation.current) return null;
    setSnapshot(result);
    return result;
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: read is bound to this order and must not restart on each render
  useEffect(() => {
    alive.current = true;
    workflow.current = '';
    locked.current = null;
    ++scope.current;
    setSnapshot(null);
    setError('');
    setProviderRejected(false);
    setSafeSelfieRetry(false);
    setNeedsSignIn(false);
    setBusy(true);
    const token = generation.current + 1;
    async function resume() {
      try {
        await read();
      } catch (failure) {
        if (alive.current && token === generation.current) {
          trackOxygenJourney('load_failed', orderId, 'loading');
          setNeedsSignIn(failure instanceof SignInRequired);
          setError(
            failure instanceof OxygenPaymentOriginUnverifiedError
              ? failure.message
              : 'Unable to load your finance application. Try again to continue.'
          );
        }
      } finally {
        if (alive.current && token === generation.current) setBusy(false);
      }
    }
    void resume();
    return () => {
      alive.current = false;
      ++generation.current;
    };
  }, [orderId]);
  async function submit(
    command: OxygenRuntimeAction,
    file?: File,
    onConfirmed?: () => Promise<void>
  ) {
    if (locked.current || !snapshot?.executionEnabled) return false;
    if (
      command.action === 'submit_address' &&
      snapshot.pending &&
      !canReplaceQueuedAddress(snapshot)
    )
      return false;
    if (
      command.action === 'selfie_link' &&
      snapshot.selfieBlock === 'existing_bvn'
    ) {
      setSafeSelfieRetry(false);
      setErrorAction('selfie_link');
      setError(oxygenExistingBvnMessage);
      return false;
    }
    if (oxygenPendingActionBlocked(snapshot, command.action)) {
      setError('Complete the previous step first.');
      return false;
    }
    const requestedAt = Date.now();
    ++generation.current;
    const lock = Symbol();
    const requestScope = scope.current;
    locked.current = lock;
    setBusy(true);
    setError('');
    setProviderRejected(false);
    setSafeSelfieRetry(false);
    setErrorAction(null);
    trackOxygenJourney(
      'action_started',
      orderId,
      snapshot.stage,
      command.action
    );
    try {
      const { result, confirmed, nextLastKey } =
        await dispatchOxygenWorkflowAction({
          snapshot,
          command,
          lastKey: lastKey.current,
          file,
        });
      lastKey.current = nextLastKey;
      if (!alive.current || requestScope !== scope.current) return false;
      if (
        confirmed &&
        (command.action === 'start_application' ||
          command.action === 'resend_customer_otp')
      )
        rememberPhoneOtpSend(snapshot.workflowId, requestedAt);
      if (confirmed && onConfirmed) await onConfirmed();
      if (!alive.current || requestScope !== scope.current) return false;
      setSnapshot(result);
      trackOxygenJourney(
        'action_response_received',
        orderId,
        result.stage,
        command.action
      );
      return confirmed;
    } catch (failure) {
      if (!alive.current || requestScope !== scope.current) return false;
      trackOxygenJourney(
        'action_unconfirmed',
        orderId,
        snapshot.stage,
        command.action
      );
      let recovered: OxygenRuntimeSnapshot | null = null;
      try {
        recovered = await read();
      } catch {
        /* Preserve last known snapshot. */
      }
      if (alive.current && requestScope === scope.current) {
        setSafeSelfieRetry(
          command.action === 'selfie_link' &&
            mayRetryFailedSelfie(snapshot, recovered, failure)
        );
        setErrorAction(command.action);
        setProviderRejected(
          failure instanceof OxygenProviderRejectionError ||
            (command.action === 'approve_booking' &&
              failure instanceof OxygenInvalidOtpError)
        );
        setError(oxygenSubmitErrorMessage(failure, command.action, recovered));
      }
      return false;
    } finally {
      if (locked.current === lock) locked.current = null;
      if (alive.current && requestScope === scope.current) setBusy(false);
    }
  }
  async function readSaved() {
    if (locked.current || !workflow.current) return;
    const lock = Symbol();
    locked.current = lock;
    try {
      await read();
    } finally {
      if (locked.current === lock) locked.current = null;
    }
  }
  async function refresh() {
    if (locked.current) return;
    const lock = Symbol();
    locked.current = lock;
    setBusy(true);
    const token = generation.current + 1;
    try {
      const result = await read();
      if (alive.current && result) {
        setNeedsSignIn(false);
        setError('');
        setProviderRejected(false);
        setErrorAction(null);
        setSafeSelfieRetry(false);
      }
    } catch (failure) {
      if (alive.current && token === generation.current) {
        setNeedsSignIn(failure instanceof SignInRequired);
        setError(
          failure instanceof OxygenPaymentOriginUnverifiedError
            ? failure.message
            : 'We couldn’t check for an update. Your progress is saved.'
        );
      }
    } finally {
      if (locked.current === lock) locked.current = null;
      if (alive.current && token === generation.current) setBusy(false);
    }
  }
  return {
    snapshot,
    busy,
    error,
    providerRejected,
    errorAction,
    safeSelfieRetry,
    clearError: () => {
      setError('');
      setProviderRejected(false);
    },
    submit,
    refresh,
    readSaved,
    needsSignIn,
  };
}
