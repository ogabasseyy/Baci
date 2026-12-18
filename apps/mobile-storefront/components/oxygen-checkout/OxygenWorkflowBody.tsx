import { useState } from 'react';
import { Text, View } from 'react-native';
import { resendOxygenPhoneCode } from '@/services/oxygen/resend-phone-code';
import { OxygenApplicationFlow } from './OxygenApplicationFlow';
import { OxygenApprovalFlow } from './OxygenApprovalFlow';
import { OxygenBookedAddress } from './OxygenBookedAddress';
import { OxygenEligibilityState } from './OxygenEligibilityState';
import { useOxygenColors } from './OxygenFormPrimitives';
import { OxygenHostedModal } from './OxygenHostedModal';
import { OxygenIdentityStep } from './OxygenIdentityStep';
import { OxygenOfferRefresh } from './OxygenOfferRefresh';
import { OxygenPaymentStep } from './OxygenPaymentStep';
import { OxygenPendingRecovery } from './OxygenPendingRecovery';
import { OxygenPlanStep } from './OxygenPlanStep';
import {
  canRefreshOxygenSavedApprovalOffers,
  oxygenPrebookingStep,
  oxygenSavedApprovalOffersMissing,
  oxygenSelfieRequired,
  oxygenUnfinishedPayment,
} from './oxygen-checkout-presentation';
import { canOpenOxygenHostedUrl } from './oxygen-hosted-navigation';
import { useOxygenBookingAddress } from './use-oxygen-booking-address';
import { useOxygenEligibilityProgress } from './use-oxygen-eligibility-progress';
import { useOxygenHostedStep } from './use-oxygen-hosted-step';
import { useOxygenInitialNin } from './use-oxygen-initial-nin';
import {
  deriveOxygenJourneyStage,
  type OxygenWorkflowBodyProps,
  resolveOxygenPlanSelection,
  useOxygenJourneyStageSync,
  useOxygenWorkflowTelemetry,
} from './use-oxygen-journey-telemetry';
import { useOxygenPhoneMarker } from './use-oxygen-phone-marker';
export function OxygenWorkflowBody({
  orderId,
  onStageChange,
  focused,
  hostedHandlesForeground,
  onChooseAnotherPaymentMethod,
  onViewOrders,
  snapshot,
  client,
  controller,
  capabilities,
  busy,
  productAmount,
  scopeKey,
  selfieRetryAttempt,
  prefill,
}: OxygenWorkflowBodyProps) {
  const colors = useOxygenColors();
  const phoneMarker = useOxygenPhoneMarker(
    `${scopeKey}:${snapshot.workflowId}`
  );
  const bookingAddress = useOxygenBookingAddress(
    `${scopeKey}:${snapshot.workflowId}`,
    snapshot.version,
    !focused || busy || !snapshot.executionEnabled,
    prefill
  );
  const [equity, setEquity] = useState<number | null>(null);
  const [tenure, setTenure] = useState<number | null>(null);
  const s = snapshot.state;
  const prebookingStep = oxygenPrebookingStep(snapshot);
  const {
    trackingOrderId,
    formStep,
    setFormStep,
    stageRef,
    trackedController,
    command,
  } = useOxygenWorkflowTelemetry({
    orderId,
    snapshot,
    controller,
  });
  const { limits, selectedTenure, selectedEquity } = resolveOxygenPlanSelection(
    s,
    productAmount,
    equity,
    tenure
  );
  const disabled =
    !focused || busy || !snapshot.executionEnabled || Boolean(snapshot.pending);
  const paymentConfirmed =
    snapshot.stage === 'ready_for_activation' ||
    (s.paymentComplete && s.setupComplete);
  const savedOffersMissing = oxygenSavedApprovalOffersMissing(snapshot);
  const unfinishedPayment = oxygenUnfinishedPayment(snapshot);
  const paymentUrl =
    unfinishedPayment &&
    capabilities &&
    canOpenOxygenHostedUrl(unfinishedPayment.url, 'payment', capabilities)
      ? unfinishedPayment.url
      : undefined;
  const {
    hosted,
    requesting,
    renewal,
    open: setHosted,
    refresh,
    close,
    openApprovedPayment,
    paymentOpened,
  } = useOxygenHostedStep({
    snapshot,
    client,
    controller: trackedController,
    disabled,
    ready: Boolean(capabilities),
    paymentUrl,
    selfieRetryAttempt,
  });
  useOxygenJourneyStageSync(
    deriveOxygenJourneyStage(snapshot, { formStep, hosted }),
    stageRef,
    onStageChange
  );
  const eligibilityProgress = useOxygenEligibilityProgress(
    snapshot,
    trackedController,
    disabled
  );
  const initialNinRunning = useOxygenInitialNin(
    snapshot,
    trackedController,
    disabled
  );
  const selfieRequired = oxygenSelfieRequired(snapshot);
  const url = hosted === 'selfie' ? s.selfieUrl : paymentUrl;
  if (bookingAddress.prompt) return bookingAddress.prompt;
  return (
    <View style={{ gap: 16 }}>
      <OxygenApplicationFlow
        orderId={trackingOrderId}
        onFormStepChange={setFormStep}
        checkoutHomeAddress={
          prefill?.home_street ? { kind: 'delivery', fields: prefill } : null
        }
        prefill={prefill}
        snapshot={snapshot}
        client={client}
        busy={disabled}
        onExecute={trackedController.execute}
        scopeKey={snapshot.workflowId}
        phoneSentAt={phoneMarker.sentAt}
        onPhoneSentAt={phoneMarker.mark}
        onResendPhone={() => resendOxygenPhoneCode(trackedController)}
        selfieRequired={selfieRequired}
        selfieLoading={disabled || requesting}
        onContinueSelfie={() =>
          s.selfieUrl ? setHosted('selfie') : void command('selfie_link')
        }
      />
      {prebookingStep === 'eligibility' ? (
        <OxygenEligibilityState
          onChooseAnotherPaymentMethod={onChooseAnotherPaymentMethod}
          status={s.eligibilityStatus}
          eligible={s.eligible}
          failureReason={s.eligibilityFailureReason}
          failureExplanation={s.eligibilityFailureExplanation}
          progress={s.eligibilityProgress}
          identityComplete={Boolean(
            s.kyc?.phone_status === 'DONE' &&
              s.kyc?.bvn_status === 'DONE' &&
              s.kyc?.selfie_status === 'DONE'
          )}
          bankStatus={s.kyc?.bank_status}
          delayed={eligibilityProgress.delayed}
          disabled={disabled}
          hasError={Boolean(controller.getState().error)}
          onRetry={() => void command('refresh_eligibility')}
          onViewOrders={onViewOrders}
        />
      ) : null}
      {prebookingStep === 'verification' && !selfieRequired ? (
        <OxygenIdentityStep
          snapshot={snapshot}
          busy={disabled}
          verifyingRequest={initialNinRunning}
          onVerify={() => void command('validate_nin')}
          onRefresh={() => void command('refresh_kyc')}
        />
      ) : null}
      {savedOffersMissing ||
      (snapshot.stage === 'plan_required' && !s.offers) ? (
        <OxygenOfferRefresh
          disabled={
            disabled ||
            (savedOffersMissing &&
              !canRefreshOxygenSavedApprovalOffers(snapshot))
          }
          onRefresh={() => void command('refresh_eligibility')}
        />
      ) : null}
      {snapshot.stage === 'plan_required' && s.offers ? (
        <OxygenPlanStep
          limits={limits}
          equityPercentage={selectedEquity}
          tenure={selectedTenure}
          onEquityChange={setEquity}
          onTenureChange={(value) => {
            setEquity(selectedEquity);
            setTenure(value);
          }}
          busy={disabled}
          onBook={(value) =>
            bookingAddress.run(
              (homeAddress) =>
                void trackedController.execute({ ...value, homeAddress })
            )
          }
        />
      ) : null}
      {snapshot.stage === 'booked' ? (
        <OxygenBookedAddress
          snapshot={snapshot}
          client={client}
          bookingAddress={bookingAddress.address}
          checkoutAddress={
            prefill?.home_street ? { kind: 'delivery', fields: prefill } : null
          }
          busy={busy}
          onExecute={trackedController.execute}
          onRefresh={() => void command('refresh_kyc')}
        />
      ) : null}
      {snapshot.stage === 'approval_required' && !savedOffersMissing ? (
        <OxygenApprovalFlow
          snapshot={snapshot}
          client={client}
          controller={trackedController}
          busy={busy}
          onApproved={openApprovedPayment}
        />
      ) : null}
      {snapshot.stage === 'payment_required' ||
      snapshot.stage === 'ready_for_activation' ? (
        <OxygenPaymentStep
          state={
            paymentConfirmed
              ? 'checkpoint'
              : snapshot.pending
                ? 'confirming'
                : paymentUrl
                  ? 'ready'
                  : 'unavailable'
          }
          busy={disabled}
          showRefresh={
            !snapshot.pending &&
            (paymentConfirmed || paymentOpened || !paymentUrl)
          }
          paymentComplete={s.paymentComplete}
          upfrontAmount={s.booking?.total_upfront_payment ?? undefined}
          onContinue={() => setHosted('payment')}
          onRefresh={() => void command('refresh_payment_setup')}
        />
      ) : null}
      {snapshot.stage === 'reconciliation_required' ? (
        <Text style={{ color: colors.textSecondary }}>
          Your progress needs review. Check for an update or contact support
          before trying again.
        </Text>
      ) : null}
      {hosted && url && capabilities ? (
        <OxygenHostedModal
          url={url}
          kind={hosted}
          capabilities={capabilities}
          active={focused && snapshot.executionEnabled && !snapshot.pending}
          handlesForeground={hostedHandlesForeground}
          onRefresh={refresh}
          onExit={close}
          sessionExpired={hosted === 'selfie' && renewal.expired}
          renewing={hosted === 'selfie' && renewal.renewing}
          renewalError={renewal.error}
          onRenew={hosted === 'selfie' ? () => void renewal.renew() : undefined}
        />
      ) : null}
      {snapshot.pending ? (
        <OxygenPendingRecovery
          snapshot={snapshot}
          controller={controller}
          disabled={busy || !focused}
          onRecoverBooking={() =>
            bookingAddress.run(
              (homeAddress) => void controller.recover(homeAddress)
            )
          }
        />
      ) : null}
    </View>
  );
}
