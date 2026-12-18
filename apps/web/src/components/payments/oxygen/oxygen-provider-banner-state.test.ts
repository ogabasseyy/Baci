import { describe, expect, it } from 'vitest';
import { oxygenActiveLoanMessage } from '@/lib/payments/oxygen/booking-rejection';
import type { OxygenRuntimeSnapshot } from '@/schemas/oxygen-runtime-view';
import { deriveOxygenProviderBannerState } from './oxygen-provider-banner-state';

function makeSnapshot(
  overrides: Partial<OxygenRuntimeSnapshot> = {}
): OxygenRuntimeSnapshot {
  return {
    workflowId: 'wf-1',
    version: 1,
    stage: 'eligibility_required',
    executionEnabled: true,
    pending: null,
    state: {},
    ...overrides,
  } as OxygenRuntimeSnapshot;
}

describe('deriveOxygenProviderBannerState', () => {
  it('routes OTP failures to inline phone error instead of the workflow error banner', () => {
    const result = deriveOxygenProviderBannerState({
      snapshot: makeSnapshot({ stage: 'eligibility_required' }),
      error: 'Invalid OTP code',
      errorAction: 'validate_customer',
      needsSignIn: false,
      existingBvnError: false,
    });

    expect(result.phoneError).toBe('Invalid OTP code');
    expect(result.showErrorBanner).toBe(false);
  });

  it('shows inline error banner with exit handling for active loan or existing BVN errors', () => {
    const activeLoan = deriveOxygenProviderBannerState({
      snapshot: makeSnapshot({ bookingBlock: 'active_loan' } as never),
      error: oxygenActiveLoanMessage,
      errorAction: 'start_application',
      needsSignIn: false,
      existingBvnError: false,
    });
    expect(activeLoan.activeLoanError).toBe(true);
    expect(activeLoan.showErrorBanner).toBe(true);
    expect(activeLoan.inlineErrorHandlesExit).toBe(true);

    const existingBvn = deriveOxygenProviderBannerState({
      snapshot: makeSnapshot({ state: { eligible: false } as never }),
      error: '',
      errorAction: null,
      needsSignIn: false,
      existingBvnError: true,
    });
    expect(existingBvn.showErrorBanner).toBe(true);
    expect(existingBvn.inlineErrorHandlesExit).toBe(true);
    expect(existingBvn.unavailableHandlesExit).toBe(true);
  });
});
