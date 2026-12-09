import type { OxygenRuntimeSnapshot } from '@/schemas/oxygen-runtime-view';

export const oxygenEligibilityReasonHeader = 'x-oxygen-eligibility-reason';

/** Older checkout bundles strictly validate snapshots and cannot accept new keys. */
export function oxygenSnapshotForClient(
  snapshot: OxygenRuntimeSnapshot,
  supportsReason: boolean,
  supportsProgress = false,
  supportsSelfieBlock = false,
  supportsExplanation = false,
  supportsPhoneHandoff = false
): OxygenRuntimeSnapshot {
  const dropReason =
    !supportsReason && snapshot.state?.eligibilityFailureReason !== undefined;
  const dropExplanation =
    !supportsExplanation &&
    snapshot.state?.eligibilityFailureExplanation !== undefined;
  const dropProgress =
    !supportsProgress && snapshot.state?.eligibilityProgress !== undefined;
  const dropSelfieBlock = !supportsSelfieBlock && 'selfieBlock' in snapshot;
  const dropPhoneHandoff =
    !supportsPhoneHandoff && 'phoneHandoffAvailable' in snapshot;
  if (
    !dropReason &&
    !dropExplanation &&
    !dropProgress &&
    !dropSelfieBlock &&
    !dropPhoneHandoff
  )
    return snapshot;
  const state =
    dropReason || dropExplanation || dropProgress
      ? { ...snapshot.state }
      : snapshot.state;
  if (dropReason) delete state.eligibilityFailureReason;
  if (dropExplanation) delete state.eligibilityFailureExplanation;
  if (dropProgress) delete state.eligibilityProgress;
  const next = { ...snapshot, state };
  if (dropSelfieBlock) delete next.selfieBlock;
  if (dropPhoneHandoff) delete next.phoneHandoffAvailable;
  return next;
}
