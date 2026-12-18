import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MerchantAgentAuthContext } from '../auth-context';
import {
  claimGatewayApproval,
  finalizeGatewayApproval,
} from './approval-claim';
import { getCapabilityDescriptor } from './capability-registry';

function makeCtx(rpc: ReturnType<typeof vi.fn>): MerchantAgentAuthContext {
  return {
    supabase: { rpc } as unknown as MerchantAgentAuthContext['supabase'],
    userId: '11111111-1111-4111-8111-111111111111',
    merchantId: '22222222-2222-4222-8222-222222222222',
    merchantSlug: 'ogabassey',
    businessName: 'Ogabassey',
    access: {
      merchantId: '22222222-2222-4222-8222-222222222222',
      role: 'owner',
      isOwner: true,
      isStaff: false,
      permissions: { full_access: { all: true } },
    },
    merchantMeta: {
      currency: 'NGN',
      supportEmail: null,
      emailSenderName: null,
      taxIdentificationNumber: null,
      cacRcNumber: null,
    },
  };
}

describe('approval-claim', () => {
  beforeEach(() => {
    vi.stubEnv(
      'MERCHANT_AGENT_RPC_SECRET',
      'merchant_agent_test_secret_0123456789abcdef0123456789abcdef'
    );
  });

  it('claims a pending approval with sealed args and rejects version/args mismatch or forged IDs', async () => {
    const cap = getCapabilityDescriptor('proposePaymentReminder');
    if (!cap) throw new Error('missing cap');

    const rpc = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          claimed: true,
          approval_id: 'ap-1',
          lease_token: 'lease-tok-1',
          capability_version: 1,
          args_json: { orderId: 'ord-1' },
          args_hash: 'hash-abc',
          expected_state_json: { status: 'unpaid' },
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { claimed: false, reason: 'args_mismatch' },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { claimed: false, reason: 'version_mismatch' },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { claimed: false, reason: 'not_found' },
        error: null,
      });

    expect(
      await claimGatewayApproval(makeCtx(rpc), 'ap-1', cap, 'hash-abc')
    ).toEqual({
      claimed: true,
      approval: {
        approvalId: 'ap-1',
        leaseToken: 'lease-tok-1',
        capabilityVersion: 1,
        args: { orderId: 'ord-1' },
        argsHash: 'hash-abc',
        expectedState: { status: 'unpaid' },
      },
    });
    expect(rpc).toHaveBeenCalledWith(
      'claim_merchant_agent_approval_for_gateway',
      expect.objectContaining({
        p_approval_id: 'ap-1',
        p_expected_args_hash: 'hash-abc',
        p_server_proof: expect.objectContaining({
          action: 'gateway_claim_approval',
        }),
      })
    );

    expect(
      await claimGatewayApproval(makeCtx(rpc), 'ap-bad-args', cap, 'wrong-hash')
    ).toMatchObject({ claimed: false, code: 'APPROVAL_ARGS_MISMATCH' });

    expect(
      await claimGatewayApproval(makeCtx(rpc), 'ap-2', cap, 'hash-v2')
    ).toMatchObject({ claimed: false, code: 'CAPABILITY_VERSION_MISMATCH' });

    expect(
      await claimGatewayApproval(makeCtx(rpc), 'ap-forged', cap, 'hash-forged')
    ).toMatchObject({ claimed: false, code: 'APPROVAL_VERIFICATION_FAILED' });

    expect(
      await claimGatewayApproval(makeCtx(rpc), 'ap-no-hash', cap, '   ')
    ).toMatchObject({ claimed: false, code: 'APPROVAL_ARGS_MISMATCH' });
  });

  it('finalizes claimed approvals and returns false when RPC reports finalized:false', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: { finalized: true }, error: null })
      .mockResolvedValueOnce({ data: { finalized: false }, error: null });

    expect(
      await finalizeGatewayApproval(
        makeCtx(rpc),
        'ap-1',
        'lease-tok-1',
        'consumed'
      )
    ).toBe(true);
    expect(
      await finalizeGatewayApproval(
        makeCtx(rpc),
        'ap-missing',
        'lease-tok-stale',
        'failed'
      )
    ).toBe(false);
  });
});
