import { router, useIsFocused } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AppState, View } from 'react-native';
import { OxygenClientError } from '@/services/oxygen/errors';
import {
  type OxygenJourneyStage,
  trackOxygenJourney,
} from '@/services/oxygen/journey-events';
import type { oxygenNativeSession } from '@/services/oxygen/native-session';
import { OxygenFooterVisibility } from './OxygenActionFooter';
import { OxygenActivatedOrderStep } from './OxygenActivatedOrderStep';
import { OxygenApplicationLoading } from './OxygenApplicationLoading';
import { OxygenOtp } from './OxygenOtp';
import { OxygenWorkflowBody } from './OxygenWorkflowBody';
import { OxygenWorkflowError } from './OxygenWorkflowError';
import type { OxygenFields } from './oxygen-form-utils';
import { OxygenAction } from './oxygen-presentation';
import { oxygenShowsInlineRecovery } from './oxygen-screen-layout';
import { deriveOxygenJourneyStage } from './use-oxygen-journey-telemetry';
import { useOxygenOtpCompletion } from './use-oxygen-otp-completion';
import { useOxygenWorkflow } from './use-oxygen-workflow';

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
    payForMeToken?: string;
    prefill?: OxygenFields;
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
  const capabilityUnavailable =
    Boolean(workflow.controller) && !capabilities && !workflow.busy;
  const showRecovery =
    Boolean(workflow.error) ||
    capabilityUnavailable ||
    refreshing === 'recovery';
  const statementLinkSent = workflow.error?.code === 'statement_link_sent';
  const activated = workflow.snapshot?.stage === 'activated';
  const currentStage: OxygenJourneyStage = workflow.snapshot
    ? deriveOxygenJourneyStage(workflow.snapshot)
    : 'loading';
  const latestStageRef = useRef<OxygenJourneyStage>(currentStage);
  if (
    !workflow.snapshot ||
    !workflow.controller ||
    workflow.snapshot.stage === 'activated'
  ) {
    latestStageRef.current = currentStage;
  }
  const lastTrackedStageRef = useRef<OxygenJourneyStage | null>(null);
  const trackedLoadFailureRef = useRef(false);

  const handleStageChange = (stage: OxygenJourneyStage) => {
    latestStageRef.current = stage;
    if (lastTrackedStageRef.current === stage) return;
    lastTrackedStageRef.current = stage;
    trackOxygenJourney('stage_reached', orderId, stage);
  };

  useEffect(() => {
    trackOxygenJourney('opened', orderId, latestStageRef.current);
    let previousState = AppState.currentState;
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (
        previousState === 'active' &&
        (nextState === 'background' || nextState === 'inactive')
      ) {
        trackOxygenJourney('page_left', orderId, latestStageRef.current);
      }
      previousState = nextState;
    });
    return () => {
      subscription.remove();
      trackOxygenJourney('closed', orderId, latestStageRef.current);
    };
  }, [orderId]);

  useEffect(() => {
    const snapshot = workflow.snapshot;
    if (!snapshot || (workflow.controller && snapshot.stage !== 'activated')) {
      return;
    }
    const stage = deriveOxygenJourneyStage(snapshot);
    latestStageRef.current = stage;
    if (lastTrackedStageRef.current === stage) return;
    lastTrackedStageRef.current = stage;
    trackOxygenJourney('stage_reached', orderId, stage);
  }, [orderId, workflow.snapshot, workflow.controller]);

  useEffect(() => {
    if (
      workflow.error &&
      !workflow.snapshot &&
      !trackedLoadFailureRef.current
    ) {
      trackedLoadFailureRef.current = true;
      trackOxygenJourney('load_failed', orderId, 'loading');
    } else if (!workflow.error) {
      trackedLoadFailureRef.current = false;
    }
  }, [orderId, workflow.error, workflow.snapshot]);
  const orderPaymentConfirmed = ['paid', 'bnpl_approved'].includes(
    context.orderPaymentStatus
  );
  const refresh = async () => {
    if (!focused || refreshing || workflow.busy) return;
    const previousError = workflow.error;
    setRefreshing(showRecovery ? 'recovery' : 'progress');
    try {
      if (
        statementLinkSent &&
        capabilities &&
        workflow.snapshot?.stage === 'eligibility_required' &&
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
      if (context.payForMeToken) {
        router.replace({
          pathname: '/pay-for-me/[token]',
          params: { token: context.payForMeToken },
        });
        return;
      }
      router.replace({
        pathname: '/order-success',
        params: {
          orderId,
          orderNumber: context.orderNumber,
          paymentMethod: 'oxygen',
        },
      });
    }
  }, [
    activated,
    orderPaymentConfirmed,
    orderId,
    context.orderNumber,
    context.payForMeToken,
  ]);
  if (activated && !orderPaymentConfirmed)
    return (
      <OxygenActivatedOrderStep
        orderId={orderId}
        orderNumber={context.orderNumber}
        payForMeToken={context.payForMeToken}
      />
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
            rateLimited={
              workflow.error instanceof OxygenClientError &&
              workflow.error.status === 429
            }
            onRefresh={() => void refresh()}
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
                orderId={orderId}
                onStageChange={handleStageChange}
                focused={focused}
                hostedHandlesForeground={hostedHandlesForeground}
                selfieRetryAttempt={selfieRetryAttempt}
                onViewOrders={() =>
                  context.payForMeToken
                    ? router.replace({
                        pathname: '/pay-for-me/[token]',
                        params: { token: context.payForMeToken },
                      })
                    : router.push('/orders')
                }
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
