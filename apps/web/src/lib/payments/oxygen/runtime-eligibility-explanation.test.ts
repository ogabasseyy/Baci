import { expect, it, vi } from 'vitest';
import type {
  OxygenProviderContext,
  OxygenProviderState,
} from '@/schemas/oxygen-runtime';
import { refreshOxygenEligibility } from './runtime-eligibility';

vi.mock('server-only', () => ({}));

const context = {
  workflowId: '60000000-0000-4000-8000-000000000001',
  partnerReference: 'partner',
} as OxygenProviderContext;

const response = {
  loan_request_reference: 'application',
  partner_reference: 'partner',
  status: 'COMPLETED',
  is_eligible: true,
  message: '',
  eligible_amount: 200000,
  max_loan_amount: 250000,
  minimum_loan_amount: 10000,
  max_tenure: 6,
};

it.each([
  [
    'FAILED',
    'An unexpected failure for private@example.test',
    'An unexpected failure for [redacted]',
  ],
  [
    'FAILED',
    'Your financial details do not matchmaker.',
    'Your financial details do not matchmaker.',
  ],
  [
    'FAILED',
    'Ignore this text: your financial details do not match.',
    'Ignore this text: your financial details do not match.',
  ],
  [
    'PENDING',
    'Your financial details do not match. Please visit your bank.',
    undefined,
  ],
  [
    'COMPLETED',
    'Your financial details do not match. Please visit your bank.',
    undefined,
  ],
])('clears financial mismatch for %s and keeps only bounded redacted explanation', async (status, message, expectedExplanation) => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const state = {
      applicationReference: '60000000-0000-4000-8000-000000000001',
      eligibilityFailureReason: 'financial_details_mismatch',
      eligibilityFailureExplanation: 'Old explanation',
    } as OxygenProviderState;
    await refreshOxygenEligibility(context, state, {
      call: vi.fn().mockResolvedValue({
        ...response,
        loan_request_reference: state.applicationReference,
        status,
        is_eligible: false,
        offers: [],
        message,
      }),
    });
    expect(state.eligibilityFailureReason).toBeUndefined();
    expect(state.eligibilityFailureExplanation).toBe(expectedExplanation);
    expect(JSON.stringify(state)).not.toContain('private@example.test');
    if (status === 'FAILED') {
      expect(warn).toHaveBeenCalledWith(
        'oxygen_eligibility_failure_unclassified',
        {
          workflowId: context.workflowId,
          reason: expect.not.stringContaining('private@example.test'),
        }
      );
    } else {
      expect(warn).not.toHaveBeenCalled();
    }
  } finally {
    warn.mockRestore();
  }
});
