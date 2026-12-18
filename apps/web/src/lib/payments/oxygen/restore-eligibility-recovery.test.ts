import { beforeEach, expect, it, vi } from 'vitest';
import type { OxygenRuntimeSnapshot } from '@/schemas/oxygen-runtime-view';

const report = vi.hoisted(() => vi.fn());
vi.mock('./error-report', () => ({ readOxygenErrorReport: report }));

import { restoreOxygenEligibilityRecovery } from './restore-eligibility-recovery';

const id = '60000000-0000-4000-8000-000000000079';
const baseKyc = {
  phone_status: 'DONE' as const,
  bvn_status: 'DONE' as const,
  selfie_status: 'DONE' as const,
  nin_status: 'NOT_DONE' as const,
  bank_status: 'NOT_DONE' as const,
  address_status: 'NOT_DONE' as const,
};
const snapshot: OxygenRuntimeSnapshot = {
  workflowId: id,
  stage: 'eligibility_required',
  version: 4,
  environment: 'staging',
  executionEnabled: true,
  state: {
    applicationReference: id,
    validated: true,
    kyc: baseKyc,
  },
  checkoutAddress: {},
  checkoutPhone: '',
  approvalOtpReady: false,
  activationEnabled: false,
  settlementEnabled: false,
};
const failure = {
  workflowId: id,
  applicationReference: id,
  action: 'refresh_eligibility',
  status: 'failed',
  diagnostic: { operation: 'eligibility', providerMessage: 'private details' },
};
beforeEach(() => vi.clearAllMocks());
it('restores a failed eligibility flag without exposing diagnostics or changing identity', async () => {
  report.mockResolvedValue([failure]);
  const client = { rpc: vi.fn() };
  const worker = vi.fn().mockResolvedValue(client);
  const result = await restoreOxygenEligibilityRecovery(snapshot, worker);
  expect(report).toHaveBeenCalledExactlyOnceWith(client, id);
  expect(result.state).toEqual({
    ...snapshot.state,
    eligibilityStatus: 'failed',
  });
  expect(result.version).toBe(snapshot.version);
  expect(JSON.stringify(result)).not.toContain('private details');
  expect(client.rpc).not.toHaveBeenCalled();
});
it('allows a fresh application to follow its first eligibility check', async () => {
  report.mockResolvedValue([]);
  expect(await restoreOxygenEligibilityRecovery(snapshot, vi.fn())).toBe(
    snapshot
  );
});
it('ignores errors belonging to a different application', async () => {
  report.mockResolvedValue([{ ...failure, applicationReference: 'other' }]);
  expect(await restoreOxygenEligibilityRecovery(snapshot, vi.fn())).toBe(
    snapshot
  );
});
it.each([
  { state: { ...snapshot.state, eligible: true } },
  { state: { ...snapshot.state, bookingReference: id } },
  { state: { ...snapshot.state, validated: false } },
  { pending: { action: 'book', status: 'indeterminate', idempotencyKey: id } },
] satisfies Partial<OxygenRuntimeSnapshot>[])('never inspects or overrides completed or pending progress', async (change) => {
  const worker = vi.fn();
  const current = { ...snapshot, ...change };
  expect(await restoreOxygenEligibilityRecovery(current, worker)).toBe(current);
  expect(worker).not.toHaveBeenCalled();
  expect(report).not.toHaveBeenCalled();
});

it('preserves a saved pending assessment after an older attempt failed', async () => {
  report.mockResolvedValue([failure]);
  const current: OxygenRuntimeSnapshot = {
    ...snapshot,
    state: { ...snapshot.state, eligibilityStatus: 'pending' },
  };
  expect(await restoreOxygenEligibilityRecovery(current, vi.fn())).toBe(
    current
  );
  expect(report).not.toHaveBeenCalled();
});

it('recovers selfieBlock existing_bvn for the current application before selfie completes', async () => {
  const preSelfie: OxygenRuntimeSnapshot = {
    ...snapshot,
    stage: 'kyc_required',
    state: {
      ...snapshot.state,
      kyc: { ...baseKyc, selfie_status: 'NOT_DONE' },
    },
  };
  report.mockResolvedValue([
    {
      workflowId: id,
      applicationReference: id,
      action: 'selfie_link',
      status: 'failed',
      diagnostic: {
        operation: 'selfie',
        kind: 'http',
        outcome: 'rejected',
        httpStatus: 400,
        providerMessage: 'BVN already exists',
      },
    },
  ]);
  const client = { rpc: vi.fn() };
  const result = await restoreOxygenEligibilityRecovery(
    preSelfie,
    vi.fn().mockResolvedValue(client)
  );
  expect(result.selfieBlock).toBe('existing_bvn');
  expect(result.state.eligibilityStatus).toBeUndefined();
});

it('ignores selfie existing-BVN diagnostics from a different applicationReference', async () => {
  const preSelfie: OxygenRuntimeSnapshot = {
    ...snapshot,
    stage: 'kyc_required',
    state: {
      ...snapshot.state,
      kyc: { ...baseKyc, selfie_status: 'NOT_DONE' },
    },
  };
  report.mockResolvedValue([
    {
      workflowId: id,
      applicationReference: 'other-app-ref',
      action: 'selfie_link',
      status: 'failed',
      diagnostic: {
        operation: 'selfie',
        kind: 'http',
        outcome: 'rejected',
        httpStatus: 400,
        providerMessage: 'BVN already exists',
      },
    },
  ]);
  expect(
    await restoreOxygenEligibilityRecovery(
      preSelfie,
      vi.fn().mockResolvedValue({ rpc: vi.fn() })
    )
  ).toBe(preSelfie);
});

it('preserves pending bank-linking guidance instead of flattening statement-link-sent 400s into failed', async () => {
  report.mockResolvedValue([
    {
      workflowId: id,
      applicationReference: id,
      action: 'refresh_eligibility',
      status: 'failed',
      recordedAt: '2026-12-07T06:10:00.000Z',
      diagnostic: {
        operation: 'eligibility',
        kind: 'http',
        outcome: 'rejected',
        httpStatus: 400,
        providerMessage:
          'We have sent the account linking details to link your account to your email',
      },
    },
    {
      ...failure,
      recordedAt: '2026-12-07T06:00:00.000Z',
    },
  ]);
  const result = await restoreOxygenEligibilityRecovery(
    snapshot,
    vi.fn().mockResolvedValue({ rpc: vi.fn() })
  );
  expect(result.state.eligibilityStatus).toBe('pending');
});

it('restores failed when a newer generic eligibility error happened after statement-link-sent', async () => {
  report.mockResolvedValue([
    {
      ...failure,
      recordedAt: '2026-12-07T06:20:00.000Z',
    },
    {
      workflowId: id,
      applicationReference: id,
      action: 'refresh_eligibility',
      status: 'failed',
      recordedAt: '2026-12-07T06:10:00.000Z',
      diagnostic: {
        operation: 'eligibility',
        kind: 'http',
        outcome: 'rejected',
        httpStatus: 400,
        providerMessage:
          'We have sent the account linking details to link your account to your email',
      },
    },
  ]);
  const result = await restoreOxygenEligibilityRecovery(
    snapshot,
    vi.fn().mockResolvedValue({ rpc: vi.fn() })
  );
  expect(result.state.eligibilityStatus).toBe('failed');
});
