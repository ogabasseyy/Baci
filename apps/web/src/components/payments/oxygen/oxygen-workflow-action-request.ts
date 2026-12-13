import {
  oxygenEligibilityExplanationHeader,
  oxygenEligibilityProgressHeader,
  oxygenPhoneHandoffHeader,
  oxygenSelfieBlockHeader,
} from '@baci/shared/oxygen';
import { fetchWithCsrf } from '@/lib/api-client';
import { oxygenEligibilityReasonHeader } from '@/lib/payments/oxygen/eligibility-reason-contract';

const OXYGEN_WORKFLOW_ACTION_TIMEOUT_MS = 65_000;

export function sendOxygenWorkflowAction(body: string | FormData) {
  return fetchWithCsrf('/api/payments/oxygen/workflows/actions', {
    method: 'POST',
    body,
    cache: 'no-store',
    signal: AbortSignal.timeout(OXYGEN_WORKFLOW_ACTION_TIMEOUT_MS),
    headers: {
      [oxygenEligibilityReasonHeader]: '1',
      [oxygenEligibilityExplanationHeader]: '1',
      [oxygenEligibilityProgressHeader]: '1',
      [oxygenSelfieBlockHeader]: '1',
      [oxygenPhoneHandoffHeader]: '1',
    },
  });
}
