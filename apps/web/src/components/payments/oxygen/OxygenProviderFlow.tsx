'use client';
import { useContext, useEffect, useRef, useState } from 'react';
import { checkoutStyles } from '@/components/storefront/shared/checkout-theme';
import { oxygenActiveLoanMessage } from '@/lib/payments/oxygen/booking-rejection';
import { oxygenCustomerStep } from '@/lib/payments/oxygen/customer-step';
import { oxygenExistingBvnMessage } from '@/lib/payments/oxygen/existing-bvn';
import { trackOxygenJourney } from '@/lib/payments/oxygen/journey-events';
import { canChooseAnotherOxygenPaymentMethod } from './can-choose-another-payment-method';
import { OxygenApplicationLoading } from './OxygenApplicationLoading';
import { OxygenBookedPlanReview } from './OxygenBookedPlanReview';
import { OxygenBookingHomeScope } from './OxygenBookingHomeScope';
import { OxygenCompletedApplication } from './OxygenCompletedApplication';
import { OxygenPendingConfirmation } from './OxygenPendingConfirmation';
import { OxygenProductSummary } from './OxygenProductSummary';
import { OxygenProviderStages } from './OxygenProviderStages';
import { OxygenSignIn } from './OxygenSignIn';
import { OxygenWorkflowError } from './OxygenWorkflowError';
import { OxygenBookingHomeContext } from './oxygen-booking-home-context';
import { shouldReviewOxygenBooking } from './oxygen-booking-review';
import { canRefreshSavedOxygenOffers } from './oxygen-offer-refresh';
import type { OxygenProviderFlowProps } from './oxygen-provider-flow-types';
import { awaitingOxygenConfirmation } from './oxygen-read-recovery';
import { submitOxygenVerificationForm } from './submit-oxygen-verification-form';
import { useOxygenApprovedPayment } from './use-oxygen-approved-payment';
import { useOxygenBookingProgress } from './use-oxygen-booking-progress';
import { useOxygenConfirmationUpdates } from './use-oxygen-confirmation-updates';
import { useOxygenPlanAcceptance } from './use-oxygen-plan-acceptance';
import { useOxygenProvider } from './use-oxygen-provider';
import { useOxygenResidentialSubmission } from './use-oxygen-residential-submission';
import { useOxygenSavedUpdates } from './use-oxygen-saved-updates';
import { useOxygenSelfieHandoff } from './use-oxygen-selfie-handoff';

export function OxygenProviderFlow(props: OxygenProviderFlowProps) {
  return (
    <OxygenBookingHomeScope key={props.orderId}>
      <OxygenProviderSession {...props} />
    </OxygenBookingHomeScope>
  );
}
function OxygenProviderSession({
  orderId,
  merchantSlug,
  productAmount,
  products,
  currency,
  prefill,
  conversational,
  active = true,
  onProgress,
  onChooseAnotherPaymentMethod,
  onCanChooseAnotherPaymentMethodChange,
}: OxygenProviderFlowProps) {
  const {
    snapshot,
    busy,
    error,
    errorAction,
    safeSelfieRetry,
    clearError,
    submit,
    refresh,
    readSaved,
    needsSignIn,
  } = useOxygenProvider(orderId);
  const selfieConfirmed = useOxygenSelfieHandoff(
    snapshot,
    active,
    busy,
    submit,
    refresh
  );
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current) void refresh();
    wasActive.current = active;
  }, [active, refresh]);
  const existingBvnError =
    snapshot?.selfieBlock === 'existing_bvn' ||
    error === oxygenExistingBvnMessage;
  const canChooseAnotherPaymentMethod =
    canChooseAnotherOxygenPaymentMethod(snapshot);
  useEffect(() => {
    onCanChooseAnotherPaymentMethodChange?.(canChooseAnotherPaymentMethod);
  }, [canChooseAnotherPaymentMethod, onCanChooseAnotherPaymentMethodChange]);
  const s = snapshot?.state;
  const [acceptedPlanReference, setAcceptedPlanReference] = useState<string>();
  const acceptance = useOxygenPlanAcceptance();
  const [bookingAddress, confirmHome] = useContext(OxygenBookingHomeContext);
  const reviewBookedPlan = shouldReviewOxygenBooking(
    snapshot,
    acceptedPlanReference
  );
  const [replacingAddress, setReplacingAddress] = useState(false);
  const [comparingPlans, setComparingPlans] = useState(false);
  const [submittedAddressFor, setSubmittedAddressFor] = useState<string | null>(
    null
  );
  const addressWaiting = Boolean(
    s?.bookingReference &&
      (submittedAddressFor === s.bookingReference ||
        s.kyc?.address_status === 'PROCESSING')
  );
  useOxygenSavedUpdates(
    snapshot?.workflowId,
    active &&
      snapshot?.stage === 'booked' &&
      addressWaiting &&
      !replacingAddress,
    busy || Boolean(snapshot?.pending),
    readSaved
  );
  const bookingProgress = useOxygenBookingProgress(
    snapshot,
    busy || replacingAddress,
    error,
    active,
    addressWaiting,
    submit
  );
  const submitForm = submitOxygenVerificationForm(
    submit,
    s?.bookingReference,
    (reference) => {
      setSubmittedAddressFor(reference);
      setReplacingAddress(false);
      bookingProgress.restartAddressReview();
    }
  );
  const residential = useOxygenResidentialSubmission(
    snapshot,
    active && !reviewBookedPlan,
    busy,
    error,
    submitForm
  );
  const lastStage = useRef<string>('loading');
  useEffect(() => {
    if (!snapshot) return;
    const stage = oxygenCustomerStep(snapshot, addressWaiting);
    if (lastStage.current === stage) return;
    lastStage.current = stage;
    onProgress?.(stage);
    trackOxygenJourney('stage_reached', orderId, stage);
  }, [addressWaiting, orderId, onProgress, snapshot]);
  const disabled =
    busy ||
    !snapshot?.executionEnabled ||
    Boolean(snapshot.pending && snapshot.pending.status !== 'queued');
  const approval = useOxygenApprovedPayment(snapshot, disabled, submit);
  const awaitingConfirmation = awaitingOxygenConfirmation(snapshot);
  useOxygenConfirmationUpdates(
    snapshot?.workflowId,
    awaitingConfirmation,
    active,
    busy,
    refresh
  );
  if (snapshot?.stage === 'activated' && s?.bookingReference)
    return <OxygenCompletedApplication products={products} />;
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
  if (awaitingConfirmation && !needsSignIn)
    return (
      <OxygenPendingConfirmation
        snapshot={snapshot}
        needsSignIn={needsSignIn}
        busy={busy}
        error={error}
        refresh={refresh}
        submit={submitForm}
        checkAddress={bookingProgress.checkAddress}
        checkPending={bookingProgress.checkPending}
        selfieConfirmed={selfieConfirmed}
        setComparingPlans={setComparingPlans}
      />
    );
  if (reviewBookedPlan && snapshot && s?.bookingReference)
    return (
      <section
        className="space-y-5 p-6 pt-0"
        aria-label="Oxygen finance application"
      >
        {products && (
          <OxygenProductSummary products={products} currency={currency} />
        )}
        {(error || activeLoanError) && (
          <OxygenWorkflowError
            snapshot={snapshot}
            activeLoan={activeLoanError}
            existingBvn={existingBvnError}
            action={errorAction}
            safeSelfieRetry={safeSelfieRetry}
            error={error}
            merchantSlug={merchantSlug}
            busy={busy}
            submit={submit}
            refresh={refresh}
            onChooseAnotherPaymentMethod={onChooseAnotherPaymentMethod}
          />
        )}
        {acceptance.error && <p role="alert">{acceptance.error}</p>}
        <OxygenBookedPlanReview
          key={s.bookingReference}
          workflowId={snapshot.workflowId}
          state={s}
          busy={disabled || acceptance.busy}
          cancelUnavailablePlan={() => submit({ action: 'cancel_booking' })}
          refreshOffers={
            canRefreshSavedOxygenOffers(snapshot)
              ? () => submit({ action: 'refresh_eligibility' })
              : undefined
          }
          onAccept={(reference) => {
            void acceptance
              .accept(snapshot.workflowId, reference, readSaved)
              .then((confirmed) => {
                if (confirmed) setAcceptedPlanReference(reference);
              });
          }}
        />
      </section>
    );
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
  const unavailableHandlesExit = snapshot?.state.eligible === false;
  return (
    <section
      className="space-y-5 p-6 pt-0"
      aria-label="Oxygen finance application"
    >
      {showErrorBanner && (
        <OxygenWorkflowError
          snapshot={snapshot}
          activeLoan={activeLoanError}
          existingBvn={existingBvnError}
          action={errorAction}
          safeSelfieRetry={safeSelfieRetry}
          error={error || (existingBvnError ? oxygenExistingBvnMessage : '')}
          merchantSlug={merchantSlug}
          busy={busy}
          submit={submit}
          refresh={refresh}
          onChooseAnotherPaymentMethod={
            canChooseAnotherPaymentMethod
              ? onChooseAnotherPaymentMethod
              : undefined
          }
        />
      )}
      {busy && !snapshot && <OxygenApplicationLoading />}
      {needsSignIn && (
        <OxygenSignIn
          merchantSlug={merchantSlug}
          onSignedIn={() => window.location.reload()}
        />
      )}
      {snapshot && !existingBvnError && (
        <OxygenProviderStages
          snapshot={snapshot}
          bookingAddress={bookingAddress}
          onBookingAddressChange={confirmHome}
          flow={{
            orderId,
            productAmount,
            products,
            currency,
            prefill,
            conversational,
            active,
            onProgress,
          }}
          view={{
            disabled,
            busy,
            error,
            activeLoanError,
            phoneError,
            replacingAddress,
            addressWaiting,
            comparingPlans,
            acceptedPlanReference,
          }}
          actions={{
            submit,
            submitForm,
            readSaved,
            clearError,
            setReplacingAddress,
            setComparingPlans,
            onChooseAnotherPaymentMethod: canChooseAnotherPaymentMethod
              ? onChooseAnotherPaymentMethod
              : undefined,
          }}
          approval={approval}
          bookingProgress={bookingProgress}
          residential={residential}
        />
      )}
      {onChooseAnotherPaymentMethod &&
        canChooseAnotherPaymentMethod &&
        !inlineErrorHandlesExit &&
        !unavailableHandlesExit && (
          <button
            type="button"
            className={`min-h-11 w-full rounded-lg border px-4 py-2 text-sm font-semibold ${checkoutStyles.outlineButton}`}
            onClick={onChooseAnotherPaymentMethod}
          >
            Choose another payment method
          </button>
        )}
    </section>
  );
}
