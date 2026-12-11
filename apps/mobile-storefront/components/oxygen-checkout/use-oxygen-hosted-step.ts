import type { OxygenRuntimeSnapshot } from '@baci/shared/oxygen';
import { usePreventRemove } from 'expo-router/react-navigation';
import { useEffect, useRef, useState } from 'react';
import type { OxygenClient } from '@/services/oxygen/client';
import type { OxygenWorkflowController } from '@/services/oxygen/workflow';
import type { OxygenHostedKind } from './oxygen-hosted-navigation';
import { recordOxygenSelfieDiagnostic } from './oxygen-selfie-diagnostics';
import { useOxygenSelfieRenewal } from './use-oxygen-selfie-renewal';

type ApprovedPayment = { workflowId: string; bookingReference: string };

export function useOxygenHostedStep({
  snapshot,
  client,
  controller,
  disabled,
  ready,
  paymentUrl,
  selfieRetryAttempt = 0,
}: {
  snapshot: OxygenRuntimeSnapshot;
  client: Pick<OxygenClient, 'selfieStatus'>;
  controller: Pick<
    OxygenWorkflowController,
    'execute' | 'refresh' | 'pollHostedStatus' | 'getState'
  >;
  disabled: boolean;
  ready: boolean;
  paymentUrl?: string;
  selfieRetryAttempt?: number;
}) {
  const [selectedHosted, setHosted] = useState<OxygenHostedKind | null>(null);
  const state = snapshot.state;
  // Pending commands need their own recovery controls before a hosted step can resume.
  const selfieDone = state.kyc?.selfie_status === 'DONE';
  const selfieBlocked = !selfieDone && snapshot.selfieBlock === 'existing_bvn';
  const hosted =
    snapshot.pending ||
    selfieBlocked ||
    (selectedHosted === 'selfie' && selfieDone)
      ? null
      : selectedHosted;
  const [approvedPayment, openApprovedPayment] =
    useState<ApprovedPayment | null>(null);
  const [paymentOpened, setPaymentOpened] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const requestedAttempt = useRef<number | null>(null);
  const opened = useRef<string | null>(null);
  const dismissedSelfie = useRef<string | null>(null);
  const lastStatus = useRef<string | null>(null);
  const latestRef = useRef({ hosted, snapshot });
  latestRef.current = { hosted, snapshot };
  const selfieSyncInFlight = useRef(false);
  const syncedSelfieWorkflow = useRef<string | null>(null);
  useEffect(() => {
    if (
      !approvedPayment ||
      disabled ||
      !ready ||
      !paymentUrl ||
      snapshot.stage !== 'payment_required' ||
      state.paymentComplete ||
      approvedPayment.workflowId !== snapshot.workflowId ||
      approvedPayment.bookingReference !== state.bookingReference
    )
      return;
    openApprovedPayment(null);
    setPaymentOpened(true);
    setHosted('payment');
  }, [
    approvedPayment,
    disabled,
    ready,
    paymentUrl,
    snapshot.stage,
    snapshot.workflowId,
    state.bookingReference,
    state.paymentComplete,
  ]);
  const renewal = useOxygenSelfieRenewal({
    url: state.selfieUrl,
    enabled:
      hosted === 'selfie' &&
      ready &&
      snapshot.executionEnabled &&
      !selfieBlocked &&
      !state.bookingReference &&
      state.kyc?.selfie_status !== 'DONE',
    blocked: disabled || selfieBlocked,
    workflowId: snapshot.workflowId,
    client,
    controller,
  });
  useEffect(() => {
    if (
      !disabled &&
      !selfieBlocked &&
      ready &&
      !requesting &&
      snapshot.executionEnabled &&
      !snapshot.pending &&
      !controller.getState?.()?.error &&
      state.validated &&
      !state.selfieUrl &&
      !state.bookingReference &&
      state.kyc?.selfie_status !== 'DONE' &&
      requestedAttempt.current !== selfieRetryAttempt
    ) {
      // Only an explicit recovery can start a second request. The controller
      // still checks the canonical snapshot and local dispatch fence first.
      requestedAttempt.current = selfieRetryAttempt;
      setRequesting(true);
      void controller
        .execute({ action: 'selfie_link' })
        .finally(() => setRequesting(false));
    }
  }, [
    disabled,
    selfieBlocked,
    ready,
    requesting,
    selfieRetryAttempt,
    snapshot.executionEnabled,
    snapshot.pending,
    state.validated,
    state.selfieUrl,
    state.bookingReference,
    state.kyc?.selfie_status,
    controller,
  ]);
  useEffect(() => {
    if (
      state.kyc?.selfie_status !== 'DONE' &&
      !selfieSyncInFlight.current &&
      syncedSelfieWorkflow.current
    ) {
      syncedSelfieWorkflow.current = null;
    }
    if (selectedHosted === 'selfie' && (selfieDone || selfieBlocked)) {
      syncedSelfieWorkflow.current = snapshot.workflowId;
      setHosted(null);
    } else if (
      !disabled &&
      !selfieBlocked &&
      ready &&
      state.validated &&
      !state.bookingReference &&
      state.selfieUrl &&
      state.kyc?.selfie_status !== 'DONE' &&
      dismissedSelfie.current !== snapshot.workflowId &&
      opened.current !== state.selfieUrl
    ) {
      opened.current = state.selfieUrl;
      setHosted('selfie');
    }
  }, [
    disabled,
    selfieBlocked,
    ready,
    snapshot.workflowId,
    state.validated,
    state.bookingReference,
    state.selfieUrl,
    state.kyc?.selfie_status,
    selectedHosted,
    selfieDone,
  ]);

  async function refresh() {
    const current = latestRef.current;
    if (
      current.hosted === 'selfie' &&
      !current.snapshot.pending &&
      current.snapshot.executionEnabled &&
      current.snapshot.state.kyc?.selfie_status !== 'DONE'
    ) {
      if (
        selfieSyncInFlight.current ||
        syncedSelfieWorkflow.current === current.snapshot.workflowId
      )
        return;
      selfieSyncInFlight.current = true;
      try {
        let result: Awaited<ReturnType<OxygenClient['selfieStatus']>>;
        try {
          result = await client.selfieStatus(current.snapshot.workflowId);
        } catch (error) {
          if (lastStatus.current !== 'status_unavailable') {
            lastStatus.current = 'status_unavailable';
            recordOxygenSelfieDiagnostic('status_unavailable');
          }
          throw error;
        }
        const status = result.confirmed ? 'confirmed' : 'pending';
        if (lastStatus.current !== status) {
          lastStatus.current = status;
          recordOxygenSelfieDiagnostic(status);
        }
        if (!result.confirmed) return;
        const latestSnapshot =
          controller.getState?.()?.snapshot ?? latestRef.current.snapshot;
        if (
          latestSnapshot.workflowId !== current.snapshot.workflowId ||
          !latestSnapshot.executionEnabled ||
          latestSnapshot.pending ||
          latestSnapshot.state.kyc?.selfie_status === 'DONE'
        ) {
          if (latestSnapshot.state.kyc?.selfie_status === 'DONE')
            syncedSelfieWorkflow.current = current.snapshot.workflowId;
          return;
        }
        // Only the authenticated provider read can advance the persisted KYC.
        // Browser launch or dismissal does not confirm verification.
        syncedSelfieWorkflow.current = current.snapshot.workflowId;
        await controller.execute({ action: 'refresh_kyc' });
        const after = controller.getState?.();
        if (
          !after ||
          after.error ||
          after.snapshot?.state.kyc?.selfie_status !== 'DONE'
        ) {
          syncedSelfieWorkflow.current = null;
        }
        return;
      } finally {
        selfieSyncInFlight.current = false;
      }
    }
    await controller.pollHostedStatus();
  }
  function close() {
    if (hosted === 'selfie') dismissedSelfie.current = snapshot.workflowId;
    setHosted(null);
    if (
      hosted === 'payment' &&
      snapshot.executionEnabled &&
      !snapshot.pending &&
      snapshot.stage === 'payment_required'
    ) {
      void controller.execute({ action: 'refresh_payment_setup' });
    } else {
      void controller.refresh();
    }
  }
  // Native header/swipe Back must dismiss the selfie, not pop the checkout
  // route. The separate native Modal also routes Android system Back here.
  usePreventRemove(hosted === 'selfie', close);
  return {
    hosted,
    requesting,
    renewal,
    open: (kind: OxygenHostedKind) => {
      if (kind === 'payment') {
        openApprovedPayment(null);
        setPaymentOpened(true);
      } else {
        // An explicit reopen overrides the previous Back action for this visit.
        dismissedSelfie.current = null;
      }
      setHosted(kind);
    },
    openApprovedPayment,
    paymentOpened,
    refresh,
    close,
  };
}
