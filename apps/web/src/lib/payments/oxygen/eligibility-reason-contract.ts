import type { OxygenRuntimeSnapshot } from '@/schemas/oxygen-runtime-view';

export const oxygenEligibilityReasonHeader = 'x-oxygen-eligibility-reason';

/** Older checkout bundles strictly validate snapshots and cannot accept new keys. */
export function oxygenSnapshotForClient(
  snapshot: OxygenRuntimeSnapshot,
  supportsReason: boolean,
  supportsProgress = false,
  supportsSelfieBlock = false
): OxygenRuntimeSnapshot {
  const dropReason =
    !supportsReason && snapshot.state?.eligibilityFailureReason !== undefined;
  const dropProgress =
    !supportsProgress && snapshot.state?.eligibilityProgress !== undefined;
  const dropSelfieBlock = !supportsSelfieBlock && 'selfieBlock' in snapshot;
  if (!dropReason && !dropProgress && !dropSelfieBlock) return snapshot;
  const state =
    dropReason || dropProgress ? { ...snapshot.state } : snapshot.state;
  if (dropReason) delete state.eligibilityFailureReason;
  if (dropProgress) delete state.eligibilityProgress;
  const next = { ...snapshot, state };
  if (dropSelfieBlock) delete next.selfieBlock;
  return next;
}
