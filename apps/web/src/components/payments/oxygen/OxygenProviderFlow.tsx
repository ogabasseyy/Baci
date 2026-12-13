'use client';
import { useContext, useEffect, useRef, useState } from 'react';
import { oxygenCustomerStep } from '@/lib/payments/oxygen/customer-step';
import { oxygenExistingBvnMessage } from '@/lib/payments/oxygen/existing-bvn';
import { trackOxygenJourney } from '@/lib/payments/oxygen/journey-events';
import { OxygenApplicationLoading } from './OxygenApplicationLoading';
import { OxygenBookedPlanReviewSection } from './OxygenBookedPlanReviewSection';
import { OxygenBookingHomeScope } from './OxygenBookingHomeScope';
import { OxygenCompletedApplication } from './OxygenCompletedApplication';
import { OxygenPaymentExitButton } from './OxygenPaymentExitButton';
import { OxygenPendingConfirmation } from './OxygenPendingConfirmation';
import { OxygenProviderStages } from './OxygenProviderStages';
import { OxygenSignIn } from './OxygenSignIn';
import { OxygenWorkflowError } from './OxygenWorkflowError';
import { OxygenBookingHomeContext } from './oxygen-booking-home-context';
import { shouldReviewOxygenBooking } from './oxygen-booking-review';
import { deriveOxygenProviderBannerState } from './oxygen-provider-banner-state';
import type { OxygenProviderFlowProps } from './oxygen-provider-flow-types';
import { awaitingOxygenConfirmation } from './oxygen-read-recovery';
import { submitOxygenVerificationForm } from './submit-oxygen-verification-form';
import { useOxygenApprovedPayment } from './use-oxygen-approved-payment';
import { useOxygenBookingProgress } from './use-oxygen-booking-progress';
import { useOxygenConfirmationUpdates } from './use-oxygen-confirmation-updates';
import { useOxygenPaymentExit } from './use-oxygen-payment-exit';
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
  onPhoneHandoffAvailableChange,
}: OxygenProviderFlowProps) {
  const {
    snapshot,
    busy,
    error,
    providerRejected,
    errorAction,
    safeSelfieRetry,
    clearError,
    submit,
    refresh,
    readSaved,
    needsSignIn,
  } = useOxygenProvider(orderId);
  const existingBvnError =
    snapshot?.selfieBlock === 'existing_bvn' ||
    error === oxygenExistingBvnMessage;
  const selfieConfirmed = useOxygenSelfieHandoff(
    snapshot,
    active,
    busy,
    submit,
    refresh,
    existingBvnError
  );
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current) void refresh();
    wasActive.current = active;
  }, [active, refresh]);
  useEffect(() => {
    onPhoneHandoffAvailableChange?.(Boolean(snapshot?.phoneHandoffAvailable));
  }, [onPhoneHandoffAvailableChange, snapshot?.phoneHandoffAvailable]);
  const { chooseAnotherPaymentMethod } = useOxygenPaymentExit({
    busy,
    snapshot,
    onChooseAnotherPaymentMethod,
    onCanChooseAnotherPaymentMethodChange,
  });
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
  const {
    activeLoanError,
    phoneError,
    approvalRejection,
    showErrorBanner,
    inlineErrorHandlesExit,
    unavailableHandlesExit,
  } = deriveOxygenProviderBannerState({
    snapshot,
    error,
    errorAction,
    providerRejected,
    acceptedPlanReference,
    needsSignIn,
    existingBvnError,
  });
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
      <OxygenBookedPlanReviewSection
        snapshot={snapshot}
        products={products}
        currency={currency}
        error={error}
        activeLoanError={activeLoanError}
        existingBvnError={existingBvnError}
        errorAction={errorAction}
        safeSelfieRetry={safeSelfieRetry}
        merchantSlug={merchantSlug}
        busy={busy}
        disabled={disabled}
        acceptanceBusy={acceptance.busy}
        acceptanceError={acceptance.error}
        submit={submit}
        refresh={refresh}
        chooseAnotherPaymentMethod={chooseAnotherPaymentMethod}
        onAcceptPlan={(reference) => {
          void acceptance
            .accept(snapshot.workflowId, reference, readSaved)
            .then((confirmed) => {
              if (confirmed) setAcceptedPlanReference(reference);
            });
        }}
      />
    );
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
          providerRejected={providerRejected}
          error={error || (existingBvnError ? oxygenExistingBvnMessage : '')}
          merchantSlug={merchantSlug}
          busy={busy}
          submit={submit}
          refresh={refresh}
          onChooseAnotherPaymentMethod={chooseAnotherPaymentMethod}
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
            approvalRejection,
          }}
          actions={{
            submit,
            submitForm,
            readSaved,
            clearError,
            setReplacingAddress,
            setComparingPlans,
            onChooseAnotherPaymentMethod: chooseAnotherPaymentMethod,
          }}
          approval={approval}
          bookingProgress={bookingProgress}
          residential={residential}
        />
      )}
      {!inlineErrorHandlesExit && !unavailableHandlesExit && (
        <OxygenPaymentExitButton
          onChooseAnotherPaymentMethod={chooseAnotherPaymentMethod}
        />
      )}
    </section>
  );
}
