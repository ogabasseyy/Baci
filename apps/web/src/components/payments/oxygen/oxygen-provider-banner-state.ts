import { bookedPlanIsOffered } from '@/lib/payments/oxygen/booked-plan-offer';
import { oxygenActiveLoanMessage } from '@/lib/payments/oxygen/booking-rejection';
import type { OxygenRuntimeAction } from '@/schemas/oxygen-runtime';
import type { OxygenRuntimeSnapshot } from '@/schemas/oxygen-runtime-view';

export function deriveOxygenProviderBannerState({
  snapshot,
  error,
  errorAction,
  providerRejected,
  acceptedPlanReference,
  needsSignIn,
  existingBvnError,
}: {
  snapshot: OxygenRuntimeSnapshot | null | undefined;
  error: string;
  errorAction: OxygenRuntimeAction['action'] | null;
  providerRejected?: boolean;
  acceptedPlanReference?: string;
  needsSignIn: boolean;
  existingBvnError: boolean;
}) {
  const s = snapshot?.state;
  const activeLoanError =
    snapshot?.bookingBlock === 'active_loan' ||
    error === oxygenActiveLoanMessage;
  const phoneError =
    snapshot?.stage === 'eligibility_required' &&
    !s?.validated &&
    (errorAction === 'validate_customer' ||
      errorAction === 'resend_customer_otp')
      ? error
      : '';
  const approvalRejection =
    errorAction === 'approve_booking' &&
    providerRejected &&
    snapshot?.stage === 'approval_required' &&
    s?.booking?.status === 'BOOKED' &&
    s.bookingReference &&
    (snapshot.approvalOtpReady ||
      acceptedPlanReference === s.bookingReference) &&
    bookedPlanIsOffered(s)
      ? error
      : undefined;
  const showErrorBanner =
    (Boolean(error) || activeLoanError || existingBvnError) &&
    !phoneError &&
    !approvalRejection &&
    !needsSignIn &&
    !(
      snapshot?.stage === 'payment_required' &&
      snapshot.executionEnabled &&
      s?.bookingReference
    );
  const inlineErrorHandlesExit = Boolean(
    showErrorBanner && (existingBvnError || activeLoanError)
  );
  const unavailableHandlesExit = s?.eligible === false;

  return {
    activeLoanError,
    phoneError,
    approvalRejection,
    showErrorBanner,
    inlineErrorHandlesExit,
    unavailableHandlesExit,
  };
}
