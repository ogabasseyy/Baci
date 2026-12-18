import {
  oxygenEligibilityExplanationHeader,
  oxygenEligibilityProgressHeader,
  oxygenPhoneHandoffHeader,
  oxygenSelfieBlockHeader,
} from '@baci/shared/oxygen';
import { oxygenEligibilityActionTimeoutMs } from '@/constants/oxygen-timeouts';
import { fetchWithCsrf } from '@/lib/api-client';
import { oxygenEligibilityReasonHeader } from '@/lib/payments/oxygen/eligibility-reason-contract';
import type { OxygenRuntimeAction } from '@/schemas/oxygen-runtime';

const OXYGEN_WORKFLOW_ACTION_TIMEOUT_MS = 65_000;

export function sendOxygenWorkflowAction(
  body: string | FormData,
  action?: OxygenRuntimeAction['action']
) {
  return fetchWithCsrf('/api/payments/oxygen/workflows/actions', {
    method: 'POST',
    body,
    cache: 'no-store',
    signal: AbortSignal.timeout(
      action === 'refresh_eligibility'
        ? oxygenEligibilityActionTimeoutMs
        : OXYGEN_WORKFLOW_ACTION_TIMEOUT_MS
    ),
    headers: {
      [oxygenEligibilityReasonHeader]: '1',
      [oxygenEligibilityExplanationHeader]: '1',
      [oxygenEligibilityProgressHeader]: '1',
      [oxygenSelfieBlockHeader]: '1',
      [oxygenPhoneHandoffHeader]: '1',
    },
  });
}
