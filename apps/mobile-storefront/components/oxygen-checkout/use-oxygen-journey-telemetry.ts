import type { OxygenRuntimeSnapshot } from '@baci/shared/oxygen';
import { type RefObject, useEffect, useRef, useState } from 'react';
import type { OxygenClient } from '@/services/oxygen/client';
import {
  type OxygenJourneyStage,
  oxygenFailureMetrics,
  trackOxygenJourney,
} from '@/services/oxygen/journey-events';
import type { OxygenWorkflowController } from '@/services/oxygen/workflow';
import { oxygenPrebookingStep } from './oxygen-checkout-presentation';
import type { OxygenFields } from './oxygen-form-utils';
import { defaultOxygenEquity } from './oxygen-plan';

export interface OxygenWorkflowBodyProps {
  orderId?: string;
  onStageChange?: (stage: OxygenJourneyStage) => void;
  focused: boolean;
  hostedHandlesForeground?: RefObject<boolean>;
  onChooseAnotherPaymentMethod?: () => void;
  onViewOrders: () => void;
  snapshot: OxygenRuntimeSnapshot;
  client: OxygenClient;
  controller: OxygenWorkflowController;
  capabilities: import('@baci/shared/oxygen').OxygenMobileCapabilities | null;
  busy: boolean;
  productAmount: number;
  scopeKey: string;
  selfieRetryAttempt?: number;
  prefill?: OxygenFields;
}

export function resolveOxygenPlanSelection(
  state: OxygenRuntimeSnapshot['state'],
  productAmount: number,
  equity: number | null,
  tenure: number | null
) {
  const limits = {
    productAmount,
    eligibleAmount: state.eligibleAmount ?? 0,
    minimumAmount: state.minimumAmount ?? 0,
    maxTenure: state.maxTenure ?? 0,
    offers: state.offers,
    minEquity: 25,
    maxEquity: 90,
  };
  const selectedTenure =
    tenure ??
    (state.offers?.length
      ? Math.max(...state.offers.map((offer) => offer.tenure))
      : 1);
  const selectedEquity =
    equity ?? defaultOxygenEquity(limits, selectedTenure) ?? 25;
  return { limits, selectedTenure, selectedEquity };
}

export function deriveOxygenJourneyStage(
  snapshot: OxygenRuntimeSnapshot,
  options: {
    formStep?: 0 | 1 | 2;
    hosted?: 'selfie' | 'payment' | null;
  } = {}
): OxygenJourneyStage {
  if (
    snapshot.stage === 'application_required' &&
    !snapshot.state.applicationReference
  ) {
    const step = options.formStep ?? 0;
    return step === 0 ? 'identity' : step === 1 ? 'bank' : 'income';
  }
  if (options.hosted === 'selfie') return 'selfie';
  if (options.hosted === 'payment') return 'upfront_payment';

  const prebooking = oxygenPrebookingStep(snapshot);
  if (prebooking) return prebooking as OxygenJourneyStage;

  switch (snapshot.stage) {
    case 'booked':
      return 'address';
    case 'approval_required':
      return 'offer';
    case 'payment_required':
      return snapshot.state.paymentComplete
        ? 'repayment_setup'
        : 'upfront_payment';
    default:
      return snapshot.stage;
  }
}

export function createTrackedOxygenController(
  orderId: string,
  controller: OxygenWorkflowController,
  stageRef: { current: OxygenJourneyStage }
): OxygenWorkflowController {
  return {
    ...controller,
    execute: async (
      ...args: Parameters<OxygenWorkflowController['execute']>
    ) => {
      const startedAt = Date.now();
      const [actionCommand] = args;
      const stageBefore = stageRef.current;
      trackOxygenJourney(
        'action_started',
        orderId,
        stageBefore,
        actionCommand.action
      );
      try {
        await controller.execute(...args);
        const nextState = controller.getState();
        if (nextState.error || !nextState.snapshot) {
          trackOxygenJourney(
            'action_unconfirmed',
            orderId,
            stageBefore,
            actionCommand.action,
            oxygenFailureMetrics(startedAt, nextState.error)
          );
          return;
        }
        const stageAfter = deriveOxygenJourneyStage(nextState.snapshot);
        trackOxygenJourney(
          'action_response_received',
          orderId,
          stageAfter,
          actionCommand.action
        );
      } catch (error) {
        trackOxygenJourney(
          'action_unconfirmed',
          orderId,
          stageBefore,
          actionCommand.action,
          oxygenFailureMetrics(startedAt, error)
        );
        throw error;
      }
    },
  };
}

export function useOxygenJourneyStageSync(
  stage: OxygenJourneyStage,
  stageRef: { current: OxygenJourneyStage },
  onStageChange?: (stage: OxygenJourneyStage) => void
) {
  stageRef.current = stage;

  useEffect(() => {
    onStageChange?.(stage);
  }, [stage, onStageChange]);
}

export function useOxygenWorkflowTelemetry({
  orderId,
  snapshot,
  controller,
}: {
  orderId?: string;
  snapshot: OxygenRuntimeSnapshot;
  controller: OxygenWorkflowController;
}) {
  const [formStep, setFormStep] = useState<0 | 1 | 2>(0);
  const trackingOrderId = orderId ?? snapshot.workflowId;
  const stageRef = useRef<OxygenJourneyStage>(
    deriveOxygenJourneyStage(snapshot, { formStep })
  );
  const trackedController = createTrackedOxygenController(
    trackingOrderId,
    controller,
    stageRef
  );
  const command = (
    action:
      | 'refresh_kyc'
      | 'refresh_eligibility'
      | 'validate_nin'
      | 'refresh_payment_setup'
      | 'selfie_link'
  ) => trackedController.execute({ action });

  return {
    trackingOrderId,
    formStep,
    setFormStep,
    stageRef,
    trackedController,
    command,
  };
}
