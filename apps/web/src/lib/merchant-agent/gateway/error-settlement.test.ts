import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MerchantAgentAuthContext } from '../auth-context';
import { getCapabilityDescriptor } from './capability-registry';
import { settleExecutionError } from './error-settlement';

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

describe('settleExecutionError', () => {
  beforeEach(() => {
    vi.stubEnv(
      'MERCHANT_AGENT_RPC_SECRET',
      'merchant_agent_test_secret_0123456789abcdef0123456789abcdef'
    );
  });

  it('distinguishes confirmed vs failed reservation lock on deadline expiry', async () => {
    const cap = getCapabilityDescriptor('changePayoutBank');
    if (!cap) throw new Error('missing cap');

    const rpcFail = vi
      .fn()
      .mockResolvedValueOnce({ data: { reconciled: false }, error: null });
    const failedLock = await settleExecutionError({
      ctx: makeCtx(rpcFail),
      descriptor: cap,
      claimedApproval: undefined,
      reservationId: 'res-lock-fail',
      reservedMicros: 0,
      isDeadlineError: true,
      sideEffectCommitted: false,
      sideEffectCallbackFailed: false,
    });
    expect(failedLock?.code).toBe('EXECUTION_DEADLINE_EXCEEDED');
    expect(failedLock?.message).toContain('lock settlement failed');
  });
});
