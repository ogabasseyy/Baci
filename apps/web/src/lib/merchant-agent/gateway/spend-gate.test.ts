import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MerchantAgentAuthContext } from '../auth-context';
import {
  reconcileMerchantAgentSpend,
  reserveMerchantAgentSpend,
  resolveBillingProviderEligibility,
} from './spend-gate';

function makeCtx(rpcMock: ReturnType<typeof vi.fn>): MerchantAgentAuthContext {
  return {
    supabase: {
      rpc: rpcMock,
    } as unknown as MerchantAgentAuthContext['supabase'],
    userId: 'u-1',
    merchantId: 'm-1',
    merchantSlug: 'ogabassey',
    businessName: 'Ogabassey',
    access: {
      merchantId: 'm-1',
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

describe('spend-gate', () => {
  beforeEach(() => {
    vi.stubEnv(
      'MERCHANT_AGENT_RPC_SECRET',
      'merchant_agent_test_secret_0123456789abcdef0123456789abcdef'
    );
  });

  it('enforces merchant_funded fail-closed policy with zero platform fallback', () => {
    expect(
      resolveBillingProviderEligibility({
        billingPolicy: 'merchant_funded',
        hasMerchantByokKey: true,
        merchantByokHealthy: false,
      })
    ).toEqual({
      allowed: false,
      code: 'BYOK_FAIL_CLOSED',
      message: expect.stringContaining('Platform fallback is disabled'),
    });

    expect(
      resolveBillingProviderEligibility({
        billingPolicy: 'merchant_funded',
        hasMerchantByokKey: true,
        merchantByokHealthy: true,
      })
    ).toEqual({
      allowed: true,
      useMerchantByok: true,
      allowPlatformFallback: false,
    });
  });

  it('allows hybrid fallback only when explicit allowance remains', () => {
    expect(
      resolveBillingProviderEligibility({
        billingPolicy: 'hybrid',
        hasMerchantByokKey: false,
        merchantByokHealthy: false,
        hybridFallbackAllowanceMicros: 0,
      })
    ).toMatchObject({ allowed: false, code: 'BYOK_FAIL_CLOSED' });

    expect(
      resolveBillingProviderEligibility({
        billingPolicy: 'hybrid',
        hasMerchantByokKey: false,
        merchantByokHealthy: false,
        hybridFallbackAllowanceMicros: 100_000,
      })
    ).toEqual({
      allowed: true,
      useMerchantByok: false,
      allowPlatformFallback: true,
    });
  });

  it('reserves and reconciles spend via authenticated RPCs and fails closed on RPC error', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          allowed: true,
          reservation_id: 'res-1',
          billing_policy: 'baci_funded',
          remaining_micros: 4_995_000,
        },
        error: null,
      })
      .mockResolvedValueOnce({ data: { reconciled: true }, error: null })
      .mockResolvedValueOnce({
        data: null,
        error: { message: 'db down' },
      });

    const ctx = makeCtx(rpc);
    const reserved = await reserveMerchantAgentSpend(ctx, {
      checkpoint: 'inference',
      estimatedCostMicros: 5_000,
    });
    expect(reserved).toEqual({
      allowed: true,
      reservationId: 'res-1',
      billingPolicy: 'baci_funded',
      reservedMicros: 5_000,
      remainingBudgetMicros: 4_995_000,
    });

    const reconciled = await reconcileMerchantAgentSpend(ctx, {
      reservationId: 'res-1',
      actualCostMicros: 1_200,
    });
    expect(reconciled).toBe(true);

    const unavailable = await reserveMerchantAgentSpend(ctx, {
      checkpoint: 'inference',
      estimatedCostMicros: 5_000,
    });
    expect(unavailable).toMatchObject({
      allowed: false,
      code: 'SPEND_CHECK_UNAVAILABLE',
    });

    const rpcReplay = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          allowed: false,
          reservation_id: 'res-1',
          billing_policy: 'baci_funded',
          reason: 'already_executed',
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: {
          allowed: false,
          reservation_id: 'res-2',
          billing_policy: 'baci_funded',
          reason: 'in_progress',
        },
        error: null,
      });
    expect(
      await reserveMerchantAgentSpend(makeCtx(rpcReplay), {
        checkpoint: 'capability',
        estimatedCostMicros: 1_000,
        idempotencyKey: 'k1',
      })
    ).toMatchObject({
      allowed: false,
      code: 'IDEMPOTENT_REPLAY_ALREADY_EXECUTED',
      reservationId: 'res-1',
    });
    expect(
      await reserveMerchantAgentSpend(makeCtx(rpcReplay), {
        checkpoint: 'capability',
        estimatedCostMicros: 1_000,
        idempotencyKey: 'k2',
      })
    ).toMatchObject({
      allowed: false,
      code: 'IDEMPOTENT_REPLAY_IN_PROGRESS',
      reservationId: 'res-2',
    });

    const rpcNotFound = vi.fn().mockResolvedValueOnce({
      data: { reconciled: false, reason: 'not_found' },
      error: null,
    });
    expect(
      await reconcileMerchantAgentSpend(makeCtx(rpcNotFound), {
        reservationId: 'res-missing',
        actualCostMicros: 500,
      })
    ).toBe(false);
  });
});
