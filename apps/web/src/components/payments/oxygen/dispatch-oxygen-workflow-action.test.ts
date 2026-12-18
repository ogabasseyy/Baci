import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OxygenRuntimeSnapshot } from '@/schemas/oxygen-runtime-view';

vi.mock('./oxygen-address-recovery', () => ({
  retireQueuedAddress: vi.fn(),
  selectOxygenActionKey: vi.fn(() => 'idem-key-1'),
}));
vi.mock('./oxygen-legacy-offer-recovery-queued', () => ({
  isLegacyOfferRecoveryQueued: vi.fn(() => false),
}));
vi.mock('./oxygen-phone-recovery', () => ({
  retireQueuedPhoneVerification: vi.fn(),
}));
vi.mock('./oxygen-provider-response', () => ({
  decodeOxygenResponse: vi.fn(async (res: Response) => res.json()),
}));
vi.mock('./oxygen-read-recovery', () => ({
  pendingReadRecovery: vi.fn(() => null),
}));
vi.mock('./oxygen-retire-legacy-approval', () => ({
  retireLegacyQueuedApproval: vi.fn(),
}));
vi.mock('./oxygen-workflow-action-request', () => ({
  sendOxygenWorkflowAction: vi.fn(),
}));

import { dispatchOxygenWorkflowAction } from './dispatch-oxygen-workflow-action';
import { retireQueuedPhoneVerification } from './oxygen-phone-recovery';
import { sendOxygenWorkflowAction } from './oxygen-workflow-action-request';

const workflowId = '60000000-0000-4000-8000-000000000001';

function makeSnapshot(
  overrides: Partial<OxygenRuntimeSnapshot> = {}
): OxygenRuntimeSnapshot {
  return {
    workflowId,
    version: 3,
    stage: 'kyc_required',
    environment: 'staging',
    executionEnabled: true,
    pending: null,
    state: { validated: false },
    approvalOtpReady: false,
    activationEnabled: false,
    settlementEnabled: false,
    ...overrides,
  } as OxygenRuntimeSnapshot;
}

describe('dispatchOxygenWorkflowAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('dispatches JSON payload and marks advanced non-pending snapshot confirmed', async () => {
    vi.mocked(sendOxygenWorkflowAction).mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          workflowId,
          version: 4,
          stage: 'eligibility_required',
          environment: 'staging',
          executionEnabled: true,
          pending: null,
          state: { validated: true },
          approvalOtpReady: false,
          activationEnabled: false,
          settlementEnabled: false,
        }),
        { status: 200 }
      )
    );

    const outcome = await dispatchOxygenWorkflowAction({
      snapshot: makeSnapshot(),
      command: { action: 'validate_customer', otp: '123456' },
      lastKey: null,
    });

    expect(outcome.confirmed).toBe(true);
    expect(outcome.nextLastKey).toEqual({
      action: 'validate_customer',
      version: 3,
      key: 'idem-key-1',
    });
    expect(outcome.result.version).toBe(4);
  });

  it('retires queued customer OTP before resending phone OTP', async () => {
    vi.mocked(sendOxygenWorkflowAction).mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          workflowId,
          version: 4,
          stage: 'kyc_required',
          environment: 'staging',
          executionEnabled: true,
          pending: null,
          state: { validated: false },
          approvalOtpReady: false,
          activationEnabled: false,
          settlementEnabled: false,
        }),
        { status: 200 }
      )
    );

    await dispatchOxygenWorkflowAction({
      snapshot: makeSnapshot({
        pending: {
          action: 'validate_customer',
          status: 'queued',
          idempotencyKey: 'pending-otp-key',
        } as never,
      }),
      command: { action: 'resend_customer_otp' },
      lastKey: null,
    });

    expect(retireQueuedPhoneVerification).toHaveBeenCalledWith(
      workflowId,
      3,
      'pending-otp-key'
    );
  });

  it('rejects oversized uploaded files before posting to the backend', async () => {
    const hugeFile = new File(['x'], 'statement.pdf', {
      type: 'application/pdf',
    });
    Object.defineProperty(hugeFile, 'size', { value: 2_000_000 });

    await expect(
      dispatchOxygenWorkflowAction({
        snapshot: makeSnapshot({ stage: 'address_required' as never }),
        command: {
          action: 'submit_address',
          address: '12 Adeola Odeku',
        } as never,
        lastKey: null,
        file: hugeFile,
      })
    ).rejects.toThrow('Use a document smaller than 1.5 MB.');
    expect(sendOxygenWorkflowAction).not.toHaveBeenCalled();
  });
});
