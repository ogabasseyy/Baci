import { oxygenEligibilityPrerequisites } from '@/lib/payments/oxygen/eligibility-prerequisites';
import { oxygenExistingBvnMessage } from '@/lib/payments/oxygen/existing-bvn';
import type { OxygenRuntimeAction } from '@/schemas/oxygen-runtime';
import type { OxygenRuntimeSnapshot } from '@/schemas/oxygen-runtime-view';
import { OxygenApplicationError } from './OxygenApplicationError';
import type { SubmitOxygenForm } from './OxygenVerificationForms';
import { canRefreshSavedOxygenOffers } from './oxygen-offer-refresh';
import { oxygenRateLimitMessage } from './use-oxygen-provider';

/** Retry only the failed read check; uncertain financial commands remain untouched. */
export function OxygenWorkflowError({
  snapshot,
  action,
  safeSelfieRetry = false,
  providerRejected = false,
  activeLoan,
  existingBvn = false,
  error,
  merchantSlug,
  busy,
  submit,
  refresh,
  onChooseAnotherPaymentMethod,
}: {
  snapshot: OxygenRuntimeSnapshot | null;
  action: OxygenRuntimeAction['action'] | null;
  safeSelfieRetry?: boolean;
  providerRejected?: boolean;
  activeLoan: boolean;
  existingBvn?: boolean;
  error: string;
  merchantSlug?: string;
  busy: boolean;
  submit: SubmitOxygenForm;
  refresh: () => Promise<unknown>;
  onChooseAnotherPaymentMethod?: () => void;
}) {
  const existingBvnBlocked =
    existingBvn ||
    snapshot?.selfieBlock === 'existing_bvn' ||
    error === oxygenExistingBvnMessage;
  const retryEligibility = Boolean(
    !existingBvnBlocked &&
      !activeLoan &&
      action === 'refresh_eligibility' &&
      error !== oxygenRateLimitMessage &&
      snapshot?.executionEnabled &&
      !snapshot.pending &&
      oxygenEligibilityPrerequisites(snapshot.state) &&
      (canRefreshSavedOxygenOffers(snapshot) ||
        (!snapshot.state.bookingReference &&
          snapshot.state.eligible !== true &&
          ['eligibility_required', 'kyc_required'].includes(snapshot.stage)))
  );
  const retryNin = Boolean(
    !existingBvnBlocked &&
      action === 'validate_nin' &&
      snapshot?.executionEnabled &&
      snapshot.ninAttemptStatus === 'safe_retry' &&
      !snapshot.pending
  );
  const retryBreakdown =
    !existingBvnBlocked && action === 'refresh_details' && !snapshot?.pending;
  const retrySelfie = Boolean(
    !existingBvnBlocked &&
      safeSelfieRetry &&
      action === 'selfie_link' &&
      snapshot?.executionEnabled &&
      !snapshot.pending &&
      ['eligibility_required', 'kyc_required'].includes(snapshot.stage)
  );
  return (
    <OxygenApplicationError
      activeLoan={activeLoan}
      existingBvn={existingBvnBlocked}
      action={action}
      retryBreakdown={retryBreakdown}
      retryNin={retryNin}
      retryEligibility={retryEligibility}
      retrySelfie={retrySelfie}
      providerRejected={providerRejected}
      error={error}
      validated={snapshot?.state.validated}
      stage={snapshot?.stage}
      merchantSlug={merchantSlug}
      busy={busy}
      onChooseAnotherPaymentMethod={onChooseAnotherPaymentMethod}
      refresh={
        retrySelfie
          ? () => submit({ action: 'selfie_link' })
          : retryNin
            ? () => submit({ action: 'validate_nin' })
            : retryEligibility
              ? () => submit({ action: 'refresh_eligibility' })
              : retryBreakdown
                ? () => submit({ action: 'refresh_details' })
                : refresh
      }
    />
  );
}
