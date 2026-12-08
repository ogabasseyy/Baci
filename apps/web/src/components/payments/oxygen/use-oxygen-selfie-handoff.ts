'use client';
import { useContext, useEffect, useRef } from 'react';
import type { OxygenRuntimeSnapshot } from '@/schemas/oxygen-runtime-view';
import {
  OxygenSelfieConfirmedContext,
  OxygenSelfieDismissedContext,
  OxygenSelfieOpenContext,
  OxygenSelfieRenewalContext,
  OxygenSelfieSurfaceContext,
} from './OxygenPaymentSurfaceContext';
import type { SubmitOxygenForm } from './OxygenVerificationForms';
import { selfieLinkExpired } from './selfie-link-expired';
import { useOxygenSelfieRenewalBridge } from './use-oxygen-selfie-renewal-bridge';

export function useOxygenSelfieHandoff(
  snapshot: OxygenRuntimeSnapshot | null,
  active: boolean,
  busy: boolean,
  submit: SubmitOxygenForm,
  refresh: () => Promise<unknown>,
  blocked = false
) {
  const selfieBlocked =
    blocked ||
    (snapshot?.selfieBlock === 'existing_bvn' &&
      snapshot.state.kyc?.selfie_status !== 'DONE');
  const open = useContext(OxygenSelfieSurfaceContext);
  const confirmed = useContext(OxygenSelfieConfirmedContext);
  const register = useContext(OxygenSelfieRenewalContext);
  const dismissed = useContext(OxygenSelfieDismissedContext);
  const hostedOpen = useContext(OxygenSelfieOpenContext);
  const renew = useOxygenSelfieRenewalBridge(
    selfieBlocked ? null : snapshot,
    busy,
    submit,
    open,
    hostedOpen
  );
  useEffect(
    () => (!snapshot || selfieBlocked ? undefined : register?.(renew)),
    [snapshot, register, renew, selfieBlocked]
  );
  const opened = useRef('');
  const synced = useRef('');
  useEffect(() => {
    if (!active || selfieBlocked) {
      // The application also becomes inactive while the hosted camera is open.
      // Only a full close or terminal block should let the link reset safely.
      if (!hostedOpen || selfieBlocked) opened.current = '';
      return;
    }
    if (!snapshot || busy) return;
    const { state, workflowId } = snapshot;
    if (confirmed === workflowId) {
      if (
        state.kyc?.selfie_status === 'DONE' &&
        !snapshot.pending &&
        snapshot.stage !== 'reconciliation_required'
      ) {
        if (synced.current === workflowId) synced.current = '';
        return;
      }
      if (synced.current === workflowId) return;
      synced.current = workflowId;
      // Preserve the existing uncertain command; status confirmation is not reconciliation.
      if (snapshot.pending || snapshot.stage === 'reconciliation_required')
        void refresh();
      else void submit({ action: 'refresh_kyc' });
      return;
    }
    const url = state.selfieUrl;
    if (
      dismissed ||
      !snapshot.executionEnabled ||
      !state.validated ||
      !url ||
      (selfieLinkExpired(url) && !register) ||
      state.bookingReference ||
      state.kyc?.selfie_status === 'DONE' ||
      opened.current === url ||
      !open
    )
      return;
    if (snapshot.pending && snapshot.pending.action !== 'validate_nin') return;
    opened.current = url;
    open(url, workflowId);
  }, [
    snapshot,
    active,
    busy,
    open,
    confirmed,
    submit,
    refresh,
    register,
    dismissed,
    hostedOpen,
    selfieBlocked,
  ]);
  return (
    !selfieBlocked && Boolean(snapshot && confirmed === snapshot.workflowId)
  );
}
