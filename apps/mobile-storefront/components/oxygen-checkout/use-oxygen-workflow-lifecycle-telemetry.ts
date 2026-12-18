import type { OxygenRuntimeSnapshot } from '@baci/shared/oxygen';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import {
  type OxygenJourneyStage,
  oxygenFailureMetrics,
  trackOxygenJourney,
} from '@/services/oxygen/journey-events';
import { deriveOxygenJourneyStage } from './use-oxygen-journey-telemetry';

export function useOxygenWorkflowLifecycleTelemetry({
  orderId,
  snapshot,
  hasController,
  error,
}: {
  orderId: string;
  snapshot: OxygenRuntimeSnapshot | null;
  hasController: boolean;
  error: unknown;
}) {
  const startedAt = useRef(Date.now());
  const currentStage: OxygenJourneyStage = snapshot
    ? deriveOxygenJourneyStage(snapshot)
    : 'loading';
  const latestStageRef = useRef<OxygenJourneyStage>(currentStage);
  if (!snapshot || !hasController || snapshot.stage === 'activated') {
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
    if (!snapshot || (hasController && snapshot.stage !== 'activated')) {
      return;
    }
    const stage = deriveOxygenJourneyStage(snapshot);
    latestStageRef.current = stage;
    if (lastTrackedStageRef.current === stage) return;
    lastTrackedStageRef.current = stage;
    trackOxygenJourney('stage_reached', orderId, stage);
  }, [orderId, snapshot, hasController]);

  useEffect(() => {
    if (error && !snapshot && !trackedLoadFailureRef.current) {
      trackedLoadFailureRef.current = true;
      trackOxygenJourney(
        'load_failed',
        orderId,
        'loading',
        undefined,
        oxygenFailureMetrics(startedAt.current, error)
      );
    } else if (!error) {
      trackedLoadFailureRef.current = false;
    }
  }, [orderId, error, snapshot]);

  return handleStageChange;
}
