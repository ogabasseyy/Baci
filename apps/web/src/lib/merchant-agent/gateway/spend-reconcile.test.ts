import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MerchantAgentAuthContext } from '../auth-context';
import { getCapabilityDescriptor } from './capability-registry';
import { reconcilePostCommitSpend } from './spend-reconcile';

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

describe('reconcilePostCommitSpend', () => {
  beforeEach(() => {
    vi.stubEnv(
      'MERCHANT_AGENT_RPC_SECRET',
      'merchant_agent_test_secret_0123456789abcdef0123456789abcdef'
    );
  });

  it('skips RPC for zero-cost reservations and clamps metered actual cost to [0, reservedMicros]', async () => {
    const cap = getCapabilityDescriptor('proposePaymentReminder');
    if (!cap) throw new Error('missing cap');

    const rpcZero = vi.fn();
    expect(
      await reconcilePostCommitSpend({
        ctx: makeCtx(rpcZero),
        descriptor: cap,
        reservationId: 'zero-cost',
        reservedMicros: 0,
        isMutatingOrProposal: false,
        claimedApproval: undefined,
        data: {},
      })
    ).toEqual({ ok: true, spendReconciled: true });
    expect(rpcZero).not.toHaveBeenCalled();

    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: { reconciled: true }, error: null });
    expect(
      await reconcilePostCommitSpend({
        ctx: makeCtx(rpc),
        descriptor: cap,
        reservationId: 'res-1',
        reservedMicros: 1000,
        isMutatingOrProposal: true,
        claimedApproval: undefined,
        resolveActualCostMicros: () => 5000,
        data: {},
      })
    ).toEqual({ ok: true, spendReconciled: true });
    expect(rpc).toHaveBeenCalledWith(
      'reconcile_merchant_agent_spend',
      expect.objectContaining({ p_actual_micros: 1000 })
    );
  });

  it('fails closed on reconciliation failure for mutating capabilities', async () => {
    const cap = getCapabilityDescriptor('proposePaymentReminder');
    if (!cap) throw new Error('missing cap');

    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: { reconciled: false }, error: null });
    const res = await reconcilePostCommitSpend({
      ctx: makeCtx(rpc),
      descriptor: cap,
      reservationId: 'res-2',
      reservedMicros: 1000,
      isMutatingOrProposal: true,
      claimedApproval: undefined,
      data: {},
    });
    expect(res.ok).toBe(false);
  });
});
