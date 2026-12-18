import { router, useIsFocused } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { OxygenClientError } from '@/services/oxygen/errors';
import type { oxygenNativeSession } from '@/services/oxygen/native-session';
import { trackCheckoutPaymentStarted } from '@/services/track-checkout-payment-started';
import { OxygenFooterVisibility } from './OxygenActionFooter';
import { OxygenActivatedOrderStep } from './OxygenActivatedOrderStep';
import { OxygenApplicationLoading } from './OxygenApplicationLoading';
import { OxygenOrderPaymentSwitch } from './OxygenOrderPaymentSwitch';
import { OxygenOtp } from './OxygenOtp';
import { OxygenWorkflowBody } from './OxygenWorkflowBody';
import { OxygenWorkflowError } from './OxygenWorkflowError';
import { oxygenPrebookingStep } from './oxygen-checkout-presentation';
import type { OxygenFields } from './oxygen-form-utils';
import { OxygenAction } from './oxygen-presentation';
import { oxygenShowsInlineRecovery } from './oxygen-screen-layout';
import { useOxygenOtpCompletion } from './use-oxygen-otp-completion';
import { useOxygenWorkflow } from './use-oxygen-workflow';
import { useOxygenWorkflowLifecycleTelemetry } from './use-oxygen-workflow-lifecycle-telemetry';

type NativeSession = ReturnType<typeof oxygenNativeSession>;
export function OxygenCheckoutWorkflow({
  orderId,
  context,
}: {
  orderId: string;
  context: {
    session: NativeSession;
    total: number;
    payableTotal?: number;
    orderNumber?: string;
    orderPaymentStatus: string;
    prefill?: OxygenFields;
    trackingToken?: string;
    currency?: string;
    customerEmail?: string;
    customerName?: string;
    customerPhone?: string;
  };
}) {
  const focused = useIsFocused();
  const hostedHandlesForeground = useRef(false);
  const workflow = useOxygenWorkflow(
    orderId,
    context.session.workflow,
    hostedHandlesForeground
  );
  const completion = useOxygenOtpCompletion(workflow.snapshot);
  const routed = useRef(false);
  const [refreshing, setRefreshing] = useState<false | 'progress' | 'recovery'>(
    false
  );
  const { capabilities } = workflow;
  const [selfieRetryAttempt, setSelfieRetryAttempt] = useState(0);
  const [switchingPayment, setSwitchingPayment] = useState(false);
  const capabilityUnavailable =
    Boolean(workflow.controller) && !capabilities && !workflow.busy;
  const existingBvn =
    workflow.error?.code === 'existing_bvn' ||
    (workflow.snapshot?.selfieBlock === 'existing_bvn' &&
      workflow.snapshot.state.kyc?.selfie_status !== 'DONE');
  const showRecovery =
    Boolean(workflow.error) ||
    existingBvn ||
    capabilityUnavailable ||
    refreshing === 'recovery';
  const statementLinkSent = workflow.error?.code === 'statement_link_sent';
  const activated = workflow.snapshot?.stage === 'activated';
  const handleStageChange = useOxygenWorkflowLifecycleTelemetry({
    orderId,
    snapshot: workflow.snapshot,
    hasController: Boolean(workflow.controller),
    error: workflow.error,
  });
  const orderPaymentConfirmed = ['paid', 'bnpl_approved'].includes(
    context.orderPaymentStatus
  );
  const startedOrder = useRef<string | null>(null);
  useEffect(() => {
    if (
      !focused ||
      !workflow.snapshot ||
      activated ||
      orderPaymentConfirmed ||
      startedOrder.current === orderId
    )
      return;
    startedOrder.current = orderId;
    void trackCheckoutPaymentStarted({
      orderId,
      paymentMethod: 'oxygen',
      value: context.total,
    }).catch(() => undefined);
  }, [
    focused,
    workflow.snapshot,
    activated,
    orderPaymentConfirmed,
    orderId,
    context.total,
  ]);
  const refresh = async () => {
    if (!focused || refreshing || workflow.busy) return;
    const previousError = workflow.error;
    setRefreshing(showRecovery ? 'recovery' : 'progress');
    try {
      if (
        (statementLinkSent ||
          workflow.error?.code === 'eligibility_timeout' ||
          workflow.error?.code === 'transport' ||
          (workflow.error?.code === 'http' &&
            workflow.error.status === 409 &&
            workflow.error.dispatchState === 'unknown')) &&
        capabilities &&
        workflow.snapshot &&
        ((statementLinkSent &&
          workflow.snapshot.stage === 'eligibility_required') ||
          oxygenPrebookingStep(workflow.snapshot) === 'eligibility') &&
        !workflow.snapshot.state.bookingReference &&
        workflow.snapshot.state.eligible === undefined &&
        workflow.snapshot.executionEnabled &&
        !workflow.snapshot.pending &&
        workflow.execute
      ) {
        await workflow.execute({ action: 'refresh_eligibility' });
        return;
      }
      await workflow.refresh?.();
      const state = workflow.controller?.getState();
      const previousErrorStatus =
        previousError instanceof OxygenClientError
          ? previousError.status
          : undefined;
      const canRetrySelfieLink =
        showRecovery &&
        !existingBvn &&
        previousErrorStatus !== 409 &&
        previousErrorStatus !== 429 &&
        Boolean(state?.capabilities) &&
        !state?.error;
      if (canRetrySelfieLink) setSelfieRetryAttempt((attempt) => attempt + 1);
    } finally {
      setRefreshing(false);
    }
  };
  useEffect(() => {
    if (activated && orderPaymentConfirmed && !routed.current) {
      routed.current = true;
      router.replace({
        pathname: '/order-success',
        params: {
          orderId,
          orderNumber: context.orderNumber,
          paymentMethod: 'oxygen',
          paymentConfirmed: 'true',
        },
      });
    }
  }, [activated, orderPaymentConfirmed, orderId, context.orderNumber]);
  if (activated && !orderPaymentConfirmed)
    return (
      <OxygenActivatedOrderStep
        orderId={orderId}
        orderNumber={context.orderNumber}
      />
    );
  if (switchingPayment)
    return (
      <OxygenFooterVisibility value={false}>
        <OxygenOrderPaymentSwitch
          orderId={orderId}
          merchantId={context.session.profile.merchantId}
          userId={context.session.userId}
          orderNumber={context.orderNumber}
          total={context.total}
          payableTotal={context.payableTotal ?? context.total}
          currency={context.currency}
          trackingToken={context.trackingToken}
          customerEmail={context.customerEmail}
          customerName={context.customerName}
          customerPhone={context.customerPhone}
          onBack={() => setSwitchingPayment(false)}
        />
      </OxygenFooterVisibility>
    );
  return (
    <OxygenFooterVisibility value={!completion}>
      <View
        style={{
          flexGrow: 1,
          gap: 16,
          justifyContent: 'flex-start',
        }}
      >
        {focused && showRecovery ? (
          <OxygenWorkflowError
            busy={workflow.busy || Boolean(refreshing)}
            capabilityUnavailable={capabilityUnavailable}
            statementLinkSent={statementLinkSent}
            existingBvn={existingBvn}
            providerMessage={
              workflow.error instanceof OxygenClientError &&
              workflow.error.code === 'provider_rejected'
                ? workflow.error.providerMessage
                : undefined
            }
            rateLimited={
              workflow.error instanceof OxygenClientError &&
              workflow.error.status === 429
            }
            onRefresh={() => void refresh()}
            onChooseAnotherPaymentMethod={() => setSwitchingPayment(true)}
            onViewOrders={() => router.push('/orders')}
            onContactSupport={() => router.push('/faq')}
          />
        ) : null}
        {completion ? (
          <OxygenOtp
            scopeKey={`${completion.workflowId}/${completion.kind}/success`}
            value=""
            onChange={() => undefined}
            onComplete={() => undefined}
            pending={false}
            confirmed
            label={
              completion.kind === 'approval'
                ? 'Payment plan approved'
                : undefined
            }
          />
        ) : null}
        {workflow.snapshot && workflow.controller ? (
          <OxygenFooterVisibility value={!completion && !showRecovery}>
            <View
              style={
                completion || showRecovery ? { display: 'none' } : undefined
              }
            >
              <OxygenWorkflowBody
                onChooseAnotherPaymentMethod={() => setSwitchingPayment(true)}
                orderId={orderId}
                onStageChange={handleStageChange}
                focused={focused}
                hostedHandlesForeground={hostedHandlesForeground}
                selfieRetryAttempt={selfieRetryAttempt}
                onViewOrders={() => router.push('/orders')}
                prefill={context.prefill}
                snapshot={workflow.snapshot}
                client={context.session.client}
                controller={workflow.controller}
                capabilities={capabilities}
                busy={
                  Boolean(completion) ||
                  workflow.busy ||
                  Boolean(refreshing) ||
                  !capabilities
                }
                productAmount={
                  orderPaymentConfirmed
                    ? 0
                    : (context.payableTotal ?? context.total)
                }
                scopeKey={`${context.session.profile.storagePrefix}:${context.session.userId}:${context.session.profile.merchantId}:${orderId}`}
              />
            </View>
          </OxygenFooterVisibility>
        ) : !showRecovery ? (
          <OxygenApplicationLoading />
        ) : null}
        {focused &&
        !showRecovery &&
        !completion &&
        !workflow.busy &&
        !refreshing &&
        oxygenShowsInlineRecovery(workflow.snapshot) ? (
          <OxygenAction
            label="Check for an update"
            onPress={() => void refresh()}
          />
        ) : null}
      </View>
    </OxygenFooterVisibility>
  );
}
