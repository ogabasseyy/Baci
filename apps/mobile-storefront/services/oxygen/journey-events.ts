import type {
  OxygenRuntimeAction,
  OxygenWorkflowStage,
} from '@baci/shared/oxygen';
import { trackEvent } from '@/services/analytics-core';
import { OxygenClientError } from './errors';

export type OxygenJourneyStage =
  | OxygenWorkflowStage
  | 'loading'
  | 'identity'
  | 'bank'
  | 'income'
  | 'phone'
  | 'verification'
  | 'selfie'
  | 'eligibility'
  | 'address'
  | 'address_review'
  | 'offer'
  | 'upfront_payment'
  | 'repayment_setup';

type JourneyEvent =
  | 'opened'
  | 'closed'
  | 'page_left'
  | 'stage_reached'
  | 'step_completed'
  | 'action_started'
  | 'action_response_received'
  | 'action_unconfirmed'
  | 'load_failed';

/** Deliberately accepts no form values, URLs, provider payloads or error text. */
export function oxygenFailureMetrics(start: number, error: unknown) {
  const failure = error instanceof OxygenClientError ? error : null;
  return {
    duration_ms: Math.max(0, Date.now() - start),
    error_code: failure?.code ?? 'unknown',
    http_status: failure?.status ?? null,
    is_timeout:
      failure?.code === 'eligibility_timeout' ||
      failure?.status === 408 ||
      failure?.status === 504,
  };
}
export function trackOxygenJourney(
  event: JourneyEvent,
  orderId: string,
  stage: OxygenJourneyStage,
  action?: OxygenRuntimeAction['action'],
  metrics?: ReturnType<typeof oxygenFailureMetrics>
): void {
  trackEvent(`oxygen_application_${event}`, {
    ...metrics,
    order_id: orderId,
    provider: 'oxygen',
    stage,
    ...(action ? { action } : {}),
  });
}
