import { expect, it, vi } from 'vitest';
import { MAX_LOGGED_PROVIDER_MESSAGE_LENGTH } from '@/constants/oxygen-logging';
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

const baseResponse = {
  loan_request_reference: 'application',
  partner_reference: 'partner',
  status: 'FAILED',
  is_eligible: false,
  message: '',
  offers: [],
};

it('logs workflowId and redacted reason for an unknown failure while redacting private values from explanation', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const state: OxygenProviderState = { applicationReference: 'application' };
    await refreshOxygenEligibility(context, state, {
      call: vi.fn().mockResolvedValue({
        ...baseResponse,
        message: 'Unexpected provider error for private@example.test',
      }),
    });
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      'oxygen_eligibility_failure_unclassified',
      {
        workflowId: context.workflowId,
        reason: 'Unexpected provider error for [redacted]',
      }
    );
    expect(state.eligibilityStatus).toBe('failed');
    expect(state.eligibilityFailureReason).toBeUndefined();
    expect(state.eligibilityFailureExplanation).toBe(
      'Unexpected provider error for [redacted]'
    );
    expect(JSON.stringify(state)).not.toContain('private@example.test');
  } finally {
    warn.mockRestore();
  }
});

it('redacts secrets, phone numbers, and Bearer tokens and bounds the logged unclassified failure reason', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const state: OxygenProviderState = { applicationReference: 'application' };
    const padding = 'detail '.repeat(30);
    const rawMessage = `Auth Bearer secret-jwt-token-123 failed with api_key=super-secret-value for phone 08012345678 ${padding}`;
    await refreshOxygenEligibility(context, state, {
      call: vi.fn().mockResolvedValue({
        ...baseResponse,
        message: rawMessage,
      }),
    });
    expect(warn).toHaveBeenCalledOnce();
    const [event, metadata] = warn.mock.calls[0] as [
      string,
      { workflowId: string; reason: string },
    ];
    expect(event).toBe('oxygen_eligibility_failure_unclassified');
    expect(metadata.workflowId).toBe(context.workflowId);
    expect(metadata.reason.length).toBe(MAX_LOGGED_PROVIDER_MESSAGE_LENGTH);
    expect(metadata.reason).toBe(
      `Auth Bearer [redacted] failed with credential [redacted] for phone [redacted] ${padding}`.slice(
        0,
        MAX_LOGGED_PROVIDER_MESSAGE_LENGTH
      )
    );
    expect(metadata.reason).not.toContain('secret-jwt-token-123');
    expect(metadata.reason).not.toContain('super-secret-value');
    expect(metadata.reason).not.toContain('08012345678');
    expect(state.eligibilityFailureReason).toBeUndefined();
    expect(state).not.toHaveProperty('message');
    expect(JSON.stringify(state)).not.toContain('secret-jwt-token-123');
    expect(JSON.stringify(state)).not.toContain('super-secret-value');
    expect(JSON.stringify(state)).not.toContain('08012345678');
  } finally {
    warn.mockRestore();
  }
});

it('does not log unclassified failure warning for financial_details_mismatch', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const state: OxygenProviderState = { applicationReference: 'application' };
    await refreshOxygenEligibility(context, state, {
      call: vi.fn().mockResolvedValue({
        ...baseResponse,
        message: 'Your financial details do not match. Please visit your bank.',
      }),
    });
    expect(warn).not.toHaveBeenCalled();
    expect(state.eligibilityFailureReason).toBe('financial_details_mismatch');
  } finally {
    warn.mockRestore();
  }
});

it.each([
  'PENDING',
  'COMPLETED',
] as const)('does not log unclassified failure warning for %s status', async (status) => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const state: OxygenProviderState = { applicationReference: 'application' };
    await refreshOxygenEligibility(context, state, {
      call: vi.fn().mockResolvedValue({
        ...baseResponse,
        status,
        message: 'Provider message',
      }),
    });
    expect(warn).not.toHaveBeenCalled();
  } finally {
    warn.mockRestore();
  }
});
