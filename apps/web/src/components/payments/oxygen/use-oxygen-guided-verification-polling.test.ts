import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { OxygenRuntimeSnapshot } from '@/schemas/oxygen-runtime-view';
import { useOxygenGuidedVerificationPolling } from './use-oxygen-guided-verification-polling';

const kycDone = {
  phone_status: 'DONE' as const,
  bvn_status: 'DONE' as const,
  nin_status: 'DONE' as const,
  selfie_status: 'DONE' as const,
  bank_status: 'NOT_DONE' as const,
  address_status: 'NOT_DONE' as const,
};

const baseSnapshot: OxygenRuntimeSnapshot = {
  workflowId: '60000000-0000-4000-8000-000000000001',
  stage: 'eligibility_required',
  version: 2,
  environment: 'staging',
  executionEnabled: true,
  state: {
    validated: true,
    kyc: kycDone,
  },
  checkoutPhone: '',
  checkoutAddress: {},
  approvalOtpReady: false,
  activationEnabled: false,
  settlementEnabled: false,
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function renderPollingHook(
  snapshot: OxygenRuntimeSnapshot,
  overrides: Partial<
    Parameters<typeof useOxygenGuidedVerificationPolling>[0]
  > = {}
) {
  const submit = vi.fn().mockResolvedValue(true);
  const view = renderHook(
    (
      props: Partial<Parameters<typeof useOxygenGuidedVerificationPolling>[0]>
    ) =>
      useOxygenGuidedVerificationPolling({
        snapshot,
        active: true,
        busy: false,
        error: '',
        enabled: true,
        identityComplete: true,
        ninRequired: false,
        bankPending: false,
        selfieRequired: false,
        expiredSelfie: false,
        eligibilityFailed: false,
        lastUsableSelfie: undefined,
        selfieConfirmed: false,
        hostedRenewal: null,
        submit,
        queuedNin: false,
        ninRetry: false,
        ...props,
      }),
    { initialProps: overrides }
  );
  return { submit, view };
}

it('evicts retired workflow attempt state and resets polling for a new workflowId', async () => {
  const submit = vi.fn().mockResolvedValue(true);
  const secondSnapshot: OxygenRuntimeSnapshot = {
    ...baseSnapshot,
    workflowId: '60000000-0000-4000-8000-000000000002',
  };
  const { rerender, result } = renderHook(
    ({ snapshot }: { snapshot: OxygenRuntimeSnapshot }) =>
      useOxygenGuidedVerificationPolling({
        snapshot,
        active: true,
        busy: false,
        error: '',
        enabled: true,
        identityComplete: true,
        ninRequired: false,
        bankPending: false,
        selfieRequired: false,
        expiredSelfie: false,
        eligibilityFailed: false,
        lastUsableSelfie: undefined,
        selfieConfirmed: false,
        hostedRenewal: null,
        submit,
        queuedNin: false,
        ninRetry: false,
      }),
    {
      initialProps: {
        snapshot: {
          ...baseSnapshot,
          state: { ...baseSnapshot.state, eligibilityStatus: 'pending' },
        } as OxygenRuntimeSnapshot,
      },
    }
  );

  await act(async () => {
    await result.current.retryCheck();
  });
  expect(submit).toHaveBeenCalledTimes(1);
  expect(result.current.eligibilityAttempts).toBe(3);

  rerender({ snapshot: secondSnapshot });
  expect(result.current.eligibilityAttempts).toBe(0);

  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(submit).toHaveBeenCalledTimes(2);
  expect(submit).toHaveBeenLastCalledWith({ action: 'refresh_eligibility' });
});

it('runs a single manual retryCheck without restarting automatic burst polls', async () => {
  const { submit, view } = renderPollingHook({
    ...baseSnapshot,
    state: { ...baseSnapshot.state, eligibilityStatus: 'pending' },
  });

  await act(async () => {
    await vi.advanceTimersByTimeAsync(25_000);
  });
  expect(submit).not.toHaveBeenCalled();

  await act(async () => {
    await view.result.current.retryCheck();
  });
  expect(submit).toHaveBeenCalledTimes(1);
  expect(submit).toHaveBeenLastCalledWith({ action: 'refresh_eligibility' });

  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(submit).toHaveBeenCalledTimes(1);
});
