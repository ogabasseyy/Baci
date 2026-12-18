import 'server-only';
import type { OxygenRuntimeSnapshot } from '@/schemas/oxygen-runtime-view';
import { oxygenEligibilityPrerequisites } from './eligibility-prerequisites';
import { readOxygenErrorReport } from './error-report';
import { hasOxygenExistingBvnReport } from './existing-bvn';
import type { OxygenRuntimeRpc } from './runtime-service';
import { oxygenStatementLinkSentRejection } from './statement-linking';

/** Called only after the customer's ownership-scoped status read succeeds. */
export async function restoreOxygenEligibilityRecovery(
  snapshot: OxygenRuntimeSnapshot,
  worker: () => Promise<OxygenRuntimeRpc>
): Promise<OxygenRuntimeSnapshot> {
  const canInspect =
    snapshot.executionEnabled &&
    !snapshot.pending &&
    !snapshot.state.bookingReference &&
    Boolean(snapshot.state.validated) &&
    ['eligibility_required', 'kyc_required'].includes(snapshot.stage);

  if (!canInspect) return snapshot;

  const needsSelfieBlock =
    Boolean(snapshot.state.applicationReference) &&
    snapshot.state.kyc?.selfie_status !== 'DONE' &&
    snapshot.selfieBlock !== 'existing_bvn';
  const needsEligibility =
    snapshot.state.eligible === undefined &&
    snapshot.state.eligibilityStatus === undefined &&
    oxygenEligibilityPrerequisites(snapshot.state);

  if (!needsSelfieBlock && !needsEligibility) return snapshot;

  const reports = await readOxygenErrorReport(
    await worker(),
    snapshot.workflowId
  );

  const nextSelfieBlock =
    needsSelfieBlock &&
    snapshot.state.applicationReference &&
    hasOxygenExistingBvnReport(
      reports,
      snapshot.workflowId,
      snapshot.state.applicationReference
    )
      ? ('existing_bvn' as const)
      : undefined;

  let nextEligibilityStatus: 'failed' | 'pending' | undefined;
  if (needsEligibility) {
    const eligibilityRows = reports.filter(
      (row) =>
        row.workflowId === snapshot.workflowId &&
        row.applicationReference === snapshot.state.applicationReference &&
        row.action === 'refresh_eligibility' &&
        row.status === 'failed' &&
        row.diagnostic.operation === 'eligibility'
    );
    if (eligibilityRows.length > 0) {
      const sorted = [...eligibilityRows].sort((left, right) => {
        const rightTime = Date.parse(right.recordedAt ?? '');
        const leftTime = Date.parse(left.recordedAt ?? '');
        if (!Number.isFinite(rightTime) || !Number.isFinite(leftTime)) return 0;
        return rightTime - leftTime;
      });
      nextEligibilityStatus = oxygenStatementLinkSentRejection(
        sorted[0].diagnostic
      )
        ? 'pending'
        : 'failed';
    }
  }

  if (!nextSelfieBlock && !nextEligibilityStatus) return snapshot;

  return {
    ...snapshot,
    ...(nextSelfieBlock ? { selfieBlock: nextSelfieBlock } : {}),
    state: nextEligibilityStatus
      ? { ...snapshot.state, eligibilityStatus: nextEligibilityStatus }
      : snapshot.state,
  };
}
