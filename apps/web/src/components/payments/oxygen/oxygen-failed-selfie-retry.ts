import type { OxygenRuntimeSnapshot } from '@/schemas/oxygen-runtime-view';
import {
  OxygenExistingBvnError,
  OxygenRateLimitError,
} from './oxygen-provider-response';
import { selfieLinkExpired } from './selfie-link-expired';

/** A fresh saved status must prove the previous attempt is no longer pending. */
export function mayRetryFailedSelfie(
  previous: OxygenRuntimeSnapshot,
  current: OxygenRuntimeSnapshot | null,
  failure?: unknown
): boolean {
  if (
    failure instanceof OxygenExistingBvnError ||
    failure instanceof OxygenRateLimitError
  )
    return false;
  return Boolean(
    current &&
      current.workflowId === previous.workflowId &&
      current.version > previous.version &&
      current.executionEnabled &&
      !current.pending &&
      current.selfieBlock !== 'existing_bvn' &&
      ['eligibility_required', 'kyc_required'].includes(current.stage) &&
      current.state.validated &&
      current.state.applicationReference &&
      !current.state.bookingReference &&
      current.state.kyc?.selfie_status === 'NOT_DONE' &&
      (!current.state.selfieUrl || selfieLinkExpired(current.state.selfieUrl))
  );
}
