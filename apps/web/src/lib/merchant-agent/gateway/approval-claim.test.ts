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

  it('claims a pending approval with server proof and rejects version mismatch or forged IDs', async () => {
    const cap = getCapabilityDescriptor('proposePaymentReminder');
    if (!cap) throw new Error('missing cap');

    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: { claimed: true }, error: null })
      .mockResolvedValueOnce({
        data: { claimed: false, reason: 'version_mismatch' },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { claimed: false, reason: 'not_found' },
        error: null,
      });

    expect(await claimGatewayApproval(makeCtx(rpc), 'ap-1', cap)).toEqual({
      claimed: true,
    });
    expect(rpc).toHaveBeenCalledWith(
      'claim_merchant_agent_approval_for_gateway',
      expect.objectContaining({
        p_approval_id: 'ap-1',
        p_capability_id: 'proposePaymentReminder',
        p_expected_version: 1,
        p_server_proof: expect.objectContaining({
          action: 'gateway_claim_approval',
        }),
      })
    );

    expect(await claimGatewayApproval(makeCtx(rpc), 'ap-2', cap)).toMatchObject(
      { claimed: false, code: 'CAPABILITY_VERSION_MISMATCH' }
    );

    expect(
      await claimGatewayApproval(makeCtx(rpc), 'ap-forged', cap)
    ).toMatchObject({ claimed: false, code: 'APPROVAL_VERIFICATION_FAILED' });
  });

  it('finalizes claimed approvals and returns false when RPC reports finalized:false', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: { finalized: true }, error: null })
      .mockResolvedValueOnce({ data: { finalized: false }, error: null });

    expect(
      await finalizeGatewayApproval(makeCtx(rpc), 'ap-1', 'consumed')
    ).toBe(true);
    expect(
      await finalizeGatewayApproval(makeCtx(rpc), 'ap-missing', 'failed')
    ).toBe(false);
  });
});
