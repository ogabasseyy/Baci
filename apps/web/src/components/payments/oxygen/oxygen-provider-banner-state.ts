import { oxygenActiveLoanMessage } from '@/lib/payments/oxygen/booking-rejection';
import type { OxygenRuntimeAction } from '@/schemas/oxygen-runtime';
import type { OxygenRuntimeSnapshot } from '@/schemas/oxygen-runtime-view';

export function deriveOxygenProviderBannerState({
  snapshot,
  error,
  errorAction,
  needsSignIn,
  existingBvnError,
}: {
  snapshot: OxygenRuntimeSnapshot | null | undefined;
  error: string;
  errorAction: OxygenRuntimeAction['action'] | null;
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
  const showErrorBanner =
    (Boolean(error) || activeLoanError || existingBvnError) &&
    !phoneError &&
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
    showErrorBanner,
    inlineErrorHandlesExit,
    unavailableHandlesExit,
  };
}
