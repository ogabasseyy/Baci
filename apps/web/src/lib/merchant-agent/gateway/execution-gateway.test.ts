import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MerchantAgentAuthContext } from '../auth-context';
import { executeCapability } from './execution-gateway';

const REMINDER_OUTBOX = {
  eventType: 'merchant_agent.approval.proposed',
  aggregateType: 'order',
  resolveAggregateId: (r: { approvalId: string }) => r.approvalId,
  resolvePayload: (r: { approvalId: string }) => ({
    approvalId: r.approvalId,
  }),
};

const PAYOUT_OUTBOX = {
  eventType: 'finance.payout_bank.changed',
  aggregateType: 'merchant',
  resolveAggregateId: () => 'm-1',
  resolvePayload: () => ({}),
};

function makeCtx(
  rpc: ReturnType<typeof vi.fn>,
  attestations?: MerchantAgentAuthContext['attestations']
): MerchantAgentAuthContext {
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
    ...(attestations ? { attestations } : {}),
  };
}

describe('executeCapability (Universal Execution Gateway)', () => {
  beforeEach(() => {
    vi.stubEnv(
      'MERCHANT_AGENT_RPC_SECRET',
      'merchant_agent_test_secret_0123456789abcdef0123456789abcdef'
    );
  });

  it('requires non-empty idempotencyKey for client_key restricted capabilities and blocks restricted assistant execution', async () => {
    const rpc = vi.fn();
    const execute = vi.fn();

    const missingIdem = await executeCapability(
      makeCtx(rpc, {
        stepUpVerifiedAtMs: Date.now() - 1_000,
        humanInteractiveVerified: true,
      }),
      {
        capabilityId: 'changePayoutBank',
        surface: 'admin_interactive',
        outboxEvent: PAYOUT_OUTBOX,
        execute,
      }
    );
    expect(missingIdem).toMatchObject({
      ok: false,
      code: 'IDEMPOTENCY_KEY_REQUIRED',
    });

    const deniedAssistant = await executeCapability(makeCtx(rpc), {
      capabilityId: 'changePayoutBank',
      surface: 'admin_assistant',
      idempotencyKey: 'idem-payout-1',
      outboxEvent: PAYOUT_OUTBOX,
      execute,
    });
    expect(deniedAssistant).toEqual({
      ok: false,
      code: 'SURFACE_NOT_ENABLED',
      message: expect.stringContaining('Complete it in Baci Admin'),
      deepLinkPath: '/(admin)/settings/payouts',
    });
    expect(execute).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('enforces Checkpoint 2 spend, signals side effect, reconciles metered cost, and emits outbox event', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          allowed: true,
          reservation_id: 'res-cap-1',
          billing_policy: 'baci_funded',
          remaining_micros: 4_999_000,
        },
        error: null,
      })
      .mockResolvedValueOnce({ data: { reconciled: true }, error: null })
      .mockResolvedValueOnce({ data: { event_id: 'evt-99' }, error: null });
    const onSideEffectStarted = vi.fn();

    const result = await executeCapability(makeCtx(rpc), {
      capabilityId: 'proposePaymentReminder',
      surface: 'admin_assistant',
      onSideEffectStarted,
      resolveActualCostMicros: () => 400,
      outboxEvent: REMINDER_OUTBOX,
      execute: async () => ({ approvalId: 'ap-1' }),
    });

    expect(result).toEqual({
      ok: true,
      capabilityId: 'proposePaymentReminder',
      capabilityVersion: 1,
      outputPolicy: 'full',
      spendReconciled: true,
      outboxEmitted: true,
      data: { approvalId: 'ap-1' },
    });
    expect(onSideEffectStarted).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenNthCalledWith(
      2,
      'reconcile_merchant_agent_spend',
      expect.objectContaining({
        p_reservation_id: 'res-cap-1',
        p_actual_micros: 400,
        p_release: false,
      })
    );
  });

  it('releases spend and finalizes claimed approval as failed when execution throws', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({
        data: { claimed: true, lease_token: 'lease-tok-fail' },
        error: null,
      })
      .mockResolvedValueOnce({
        data: {
          allowed: true,
          reservation_id: 'res-cap-2',
          billing_policy: 'baci_funded',
          remaining_micros: 4_999_000,
        },
        error: null,
      })
      .mockResolvedValueOnce({ data: { finalized: true }, error: null })
      .mockResolvedValueOnce({ data: { reconciled: true }, error: null });

    await expect(
      executeCapability(makeCtx(rpc), {
        capabilityId: 'proposePaymentReminder',
        surface: 'admin_assistant',
        approvalId: '33333333-3333-4333-8333-333333333333',
        approvedCapabilityVersion: 1,
        expectedArgsHash: 'hash-fail-1',
        outboxEvent: REMINDER_OUTBOX,
        execute: async () => {
          throw new Error('downstream_failed');
        },
      })
    ).rejects.toThrow('downstream_failed');

    expect(rpc).toHaveBeenNthCalledWith(
      3,
      'finalize_merchant_agent_approval_for_gateway',
      expect.objectContaining({ p_outcome: 'failed' })
    );
    expect(rpc).toHaveBeenNthCalledWith(
      4,
      'reconcile_merchant_agent_spend',
      expect.objectContaining({
        p_reservation_id: 'res-cap-2',
        p_actual_micros: 0,
        p_release: true,
      })
    );
  });

  it('enforces emergency kill-switch via spend RPC for zero-cost restricted execute capabilities', async () => {
    const rpc = vi.fn().mockResolvedValueOnce({
      data: {
        allowed: false,
        billing_policy: 'baci_funded',
        reason: 'emergency_disabled',
      },
      error: null,
    });
    const execute = vi.fn();

    const result = await executeCapability(
      makeCtx(rpc, {
        stepUpVerifiedAtMs: Date.now() - 1_000,
        humanInteractiveVerified: true,
      }),
      {
        capabilityId: 'changePayoutBank',
        surface: 'admin_interactive',
        idempotencyKey: 'idem-kill-1',
        outboxEvent: PAYOUT_OUTBOX,
        execute,
      }
    );

    expect(result).toMatchObject({ ok: false, code: 'EMERGENCY_KILL_SWITCH' });
    expect(execute).not.toHaveBeenCalled();

    // Zero-cost read capabilities must also respect emergency_disabled kill-switch
    const rpcReadKill = vi.fn().mockResolvedValueOnce({
      data: {
        allowed: false,
        billing_policy: 'baci_funded',
        reason: 'emergency_disabled',
      },
      error: null,
    });
    const readKill = await executeCapability(makeCtx(rpcReadKill), {
      capabilityId: 'listOrders',
      surface: 'admin_assistant',
      execute,
    });
    expect(readKill).toMatchObject({
      ok: false,
      code: 'EMERGENCY_KILL_SWITCH',
    });
    expect(execute).not.toHaveBeenCalled();
  });

  it('rejects invalid branchId, missing required outboxEvent, undeclared eventType, forged approvals, and already_executed replays before execute runs', async () => {
    const rpc = vi.fn();
    const execute = vi.fn();

    expect(
      await executeCapability(makeCtx(rpc), {
        capabilityId: 'listOrders',
        surface: 'admin_assistant',
        branchId: 'not-a-uuid',
        execute,
      })
    ).toMatchObject({ ok: false, code: 'INVALID_BRANCH_ID' });

    expect(
      await executeCapability(makeCtx(rpc), {
        capabilityId: 'proposePaymentReminder',
        surface: 'admin_assistant',
        execute,
      })
    ).toMatchObject({ ok: false, code: 'MISSING_REQUIRED_OUTBOX_EVENT' });

    expect(
      await executeCapability(makeCtx(rpc), {
        capabilityId: 'proposePaymentReminder',
        surface: 'admin_assistant',
        outboxEvent: PAYOUT_OUTBOX,
        execute,
      })
    ).toMatchObject({ ok: false, code: 'UNDECLARED_OUTBOX_EVENT' });

    const rpcForged = vi.fn().mockResolvedValueOnce({
      data: { claimed: false, reason: 'not_found' },
      error: null,
    });
    expect(
      await executeCapability(makeCtx(rpcForged), {
        capabilityId: 'proposePaymentReminder',
        surface: 'admin_assistant',
        approvalId: '99999999-9999-4999-8999-999999999999',
        approvedCapabilityVersion: 1,
        expectedArgsHash: 'hash-forged',
        outboxEvent: REMINDER_OUTBOX,
        execute,
      })
    ).toMatchObject({ ok: false, code: 'APPROVAL_VERIFICATION_FAILED' });

    const rpcReplay = vi.fn().mockResolvedValueOnce({
      data: {
        allowed: false,
        reservation_id: 'res-old',
        billing_policy: 'baci_funded',
        reason: 'already_executed',
      },
      error: null,
    });
    expect(
      await executeCapability(makeCtx(rpcReplay), {
        capabilityId: 'proposePaymentReminder',
        surface: 'admin_assistant',
        idempotencyKey: 'idem-1',
        outboxEvent: REMINDER_OUTBOX,
        execute,
      })
    ).toMatchObject({
      ok: false,
      code: 'IDEMPOTENT_REPLAY_ALREADY_EXECUTED',
    });

    expect(execute).not.toHaveBeenCalled();
  });

  it('reports outboxEmitted:false for read capabilities with no declared events and handles post-commit resolver/emission failures safely', async () => {
    const rpcRead = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          allowed: true,
          reservation_id: 'res-read-1',
          billing_policy: 'baci_funded',
          reserved_micros: 0,
          remaining_micros: 5_000_000,
        },
        error: null,
      })
      .mockResolvedValueOnce({ data: { reconciled: true }, error: null });
    const readRes = await executeCapability(makeCtx(rpcRead), {
      capabilityId: 'listOrders',
      surface: 'admin_assistant',
      execute: async () => ({ orders: [] }),
    });
    expect(readRes).toMatchObject({
      ok: true,
      outboxEmitted: false,
      spendReconciled: true,
    });

    // Throwing resolveAggregateId after side effect commits: reconciles spend, marks delivery_uncertain (not failed), returns POST_COMMIT_FINALIZATION_FAILED
    const rpcResolverThrow = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          claimed: true,
          approval_id: 'ap-res-throw',
          lease_token: 'lease-res-throw',
          capability_version: 1,
          args_json: {},
          args_hash: 'h-rt',
          expected_state_json: {},
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: {
          allowed: true,
          reservation_id: 'res-rt',
          billing_policy: 'baci_funded',
          reserved_micros: 1000,
          remaining_micros: 4_999_000,
        },
        error: null,
      })
      .mockResolvedValueOnce({ data: { reconciled: true }, error: null })
      .mockResolvedValueOnce({ data: { finalized: true }, error: null });

    const throwRes = await executeCapability(makeCtx(rpcResolverThrow), {
      capabilityId: 'proposePaymentReminder',
      surface: 'admin_assistant',
      approvalId: 'ap-res-throw',
      approvedCapabilityVersion: 1,
      expectedArgsHash: 'h-rt',
      outboxEvent: {
        eventType: 'merchant_agent.approval.proposed',
        aggregateType: 'order',
        resolveAggregateId: () => {
          throw new Error('aggregate_id_resolver_boom');
        },
        resolvePayload: () => ({}),
      },
      execute: async () => ({ approvalId: 'ap-res-throw' }),
    });
    expect(throwRes).toMatchObject({
      ok: false,
      code: 'POST_COMMIT_FINALIZATION_FAILED',
    });
    expect(rpcResolverThrow).toHaveBeenNthCalledWith(
      4,
      'finalize_merchant_agent_approval_for_gateway',
      expect.objectContaining({
        p_outcome: 'delivery_uncertain',
        p_lease_token: 'lease-res-throw',
      })
    );

    const rpcFail = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          allowed: true,
          reservation_id: 'res-cap-3',
          billing_policy: 'baci_funded',
          remaining_micros: 4_999_000,
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { reconciled: false, reason: 'not_found' },
        error: null,
      })
      .mockResolvedValueOnce({ data: null, error: { message: 'outbox down' } });

    const failRes = await executeCapability(makeCtx(rpcFail), {
      capabilityId: 'proposePaymentReminder',
      surface: 'admin_assistant',
      outboxEvent: REMINDER_OUTBOX,
      execute: async () => ({ approvalId: 'ap-3' }),
    });
    expect(failRes).toMatchObject({
      ok: false,
      code: 'POST_COMMIT_FINALIZATION_FAILED',
    });
  });
});
