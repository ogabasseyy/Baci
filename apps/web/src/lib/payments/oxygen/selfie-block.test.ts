import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const mocks = vi.hoisted(() => ({
  report: vi.fn(),
}));
vi.mock('./error-report', () => ({ readOxygenErrorReport: mocks.report }));

import { oxygenRuntimeSnapshotSchema } from '@/schemas/oxygen-runtime-view';
import { oxygenActionAllowed } from './runtime-policy';
import { performOxygenAction } from './runtime-service';

const id = '60000000-0000-4000-8000-000000000001';
const appRef = '60000000-0000-4000-8000-000000000099';
const snapshot = {
  workflowId: id,
  stage: 'kyc_required' as const,
  version: 4,
  environment: 'staging' as const,
  executionEnabled: true,
  state: {
    applicationReference: appRef,
    validated: true,
    kyc: {
      phone_status: 'DONE' as const,
      bvn_status: 'DONE' as const,
      selfie_status: 'NOT_DONE' as const,
      nin_status: 'NOT_DONE' as const,
      bank_status: 'NOT_DONE' as const,
      address_status: 'NOT_DONE' as const,
    },
  },
  checkoutPhone: '',
  checkoutAddress: {},
  approvalOtpReady: false,
  activationEnabled: false,
  settlementEnabled: false,
};

beforeEach(() => vi.clearAllMocks());

it('blocks selfie_link in preflight when the snapshot already carries selfieBlock', async () => {
  const rpc = vi.fn().mockResolvedValue({
    data: { ...snapshot, selfieBlock: 'existing_bvn' },
    error: null,
  });
  const worker = vi.fn();
  const call = vi.fn();
  await expect(
    performOxygenAction({ rpc }, worker, { call }, 'partner', new Set(), {
      workflowId: id,
      version: 4,
      idempotencyKey: id,
      command: { action: 'selfie_link' },
    })
  ).rejects.toMatchObject({
    code: 'OXYGEN_EXISTING_BVN',
    dispatchState: 'not_dispatched',
  });
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(worker).not.toHaveBeenCalled();
  expect(call).not.toHaveBeenCalled();
});

it('blocks selfie_link in preflight from prior diagnostic report with zero Oxygen or enqueue calls', async () => {
  const userRpc = vi.fn().mockResolvedValue({ data: snapshot, error: null });
  const workerRpc = vi.fn();
  const worker = vi.fn().mockResolvedValue({ rpc: workerRpc });
  const call = vi.fn();
  mocks.report.mockResolvedValue([
    {
      workflowId: id,
      applicationReference: appRef,
      action: 'selfie_link',
      status: 'failed',
      diagnostic: {
        operation: 'selfie',
        kind: 'http',
        outcome: 'rejected',
        httpStatus: 400,
        providerCode: null,
        providerMessage: 'BVN already exists',
        providerRequestId: null,
        capture: 'parsed',
        occurredAt: '2026-12-07T06:00:00.000Z',
        durationMs: 120,
      },
    },
  ]);

  await expect(
    performOxygenAction(
      { rpc: userRpc },
      worker,
      { call },
      'partner',
      new Set(),
      {
        workflowId: id,
        version: 4,
        idempotencyKey: id,
        command: { action: 'selfie_link' },
      }
    )
  ).rejects.toMatchObject({
    code: 'OXYGEN_EXISTING_BVN',
    dispatchState: 'not_dispatched',
  });
  expect(mocks.report).toHaveBeenCalledTimes(1);
  expect(workerRpc).not.toHaveBeenCalled();
  expect(call).not.toHaveBeenCalled();
});

it('allows selfie_link when existing-BVN failure came from a different applicationReference', async () => {
  const parsed = oxygenRuntimeSnapshotSchema.parse({
    ...snapshot,
    selfieBlock: 'existing_bvn',
  });
  expect(oxygenActionAllowed(parsed, { action: 'selfie_link' })).toBe(false);
  expect(oxygenActionAllowed(parsed, { action: 'refresh_kyc' })).toBe(true);

  const userRpc = vi
    .fn()
    .mockResolvedValueOnce({ data: snapshot, error: null })
    .mockResolvedValueOnce({
      data: {
        commandId: '60000000-0000-4000-8000-000000000123',
        status: 'queued',
      },
      error: null,
    })
    .mockResolvedValueOnce({ data: snapshot, error: null });
  const workerRpc = vi
    .fn()
    .mockResolvedValueOnce({
      data: {
        context: {
          workflowId: id,
          stage: 'kyc_required',
          version: 4,
          environment: 'staging',
          partnerReference: 'partner',
          merchantReference: null,
          orderId: id,
          productAmount: 400000,
          orderPhone: '08012345678',
          productName: 'Order 1',
          address: 'Street',
          state: snapshot.state,
        },
        command: { action: 'selfie_link' },
      },
      error: null,
    })
    .mockResolvedValueOnce({
      data: {},
      error: null,
    });
  const call = vi.fn().mockResolvedValue({ url: 'https://selfie.example' });
  mocks.report.mockResolvedValue([
    {
      workflowId: id,
      applicationReference: '60000000-0000-4000-8000-000000000888',
      action: 'selfie_link',
      status: 'failed',
      diagnostic: {
        operation: 'selfie',
        kind: 'http',
        outcome: 'rejected',
        httpStatus: 400,
        providerCode: null,
        providerMessage: 'BVN already exists',
        providerRequestId: null,
        capture: 'parsed',
        occurredAt: '2026-12-07T06:00:00.000Z',
        durationMs: 120,
      },
    },
  ]);

  await performOxygenAction(
    { rpc: userRpc },
    vi.fn().mockResolvedValue({ rpc: workerRpc }),
    { call },
    'partner',
    new Set(['selfie.example']),
    {
      workflowId: id,
      version: 4,
      idempotencyKey: id,
      command: { action: 'selfie_link' },
    }
  );
  expect(call).toHaveBeenCalledTimes(1);
});
