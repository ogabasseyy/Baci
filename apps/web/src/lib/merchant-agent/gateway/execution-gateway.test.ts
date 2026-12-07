import { describe, expect, it, vi } from 'vitest';
import type { MerchantAgentAuthContext } from '../auth-context';
import { executeCapability } from './execution-gateway';

function makeCtx(rpc: ReturnType<typeof vi.fn>): MerchantAgentAuthContext {
  return {
    supabase: { rpc } as unknown as MerchantAgentAuthContext['supabase'],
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

describe('executeCapability (Universal Execution Gateway)', () => {
  it('blocks restricted capabilities on admin_assistant with deepLinkPath before handler runs', async () => {
    const rpc = vi.fn();
    const execute = vi.fn();

    const result = await executeCapability(makeCtx(rpc), {
      capabilityId: 'changePayoutBank',
      surface: 'admin_assistant',
      execute,
    });

    expect(result).toEqual({
      ok: false,
      code: 'SURFACE_NOT_ENABLED',
      message: expect.stringContaining('Complete it in Baci Admin'),
      deepLinkPath: '/(admin)/settings/payouts',
    });
    expect(execute).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('enforces Checkpoint 2 spend reservation, signals side effect, reconciles spend, and emits outbox event', async () => {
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
      outboxEvent: {
        eventType: 'merchant_agent.approval.proposed',
        aggregateType: 'order',
        resolveAggregateId: (r: { approvalId: string }) => r.approvalId,
        resolvePayload: (r: { approvalId: string }) => ({
          approvalId: r.approvalId,
        }),
      },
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
      1,
      'reserve_merchant_agent_spend',
      expect.objectContaining({
        p_checkpoint: 'capability',
        p_capability_id: 'proposePaymentReminder',
        p_estimated_micros: 1_000,
      })
    );
    expect(rpc).toHaveBeenNthCalledWith(
      2,
      'reconcile_merchant_agent_spend',
      expect.objectContaining({
        p_reservation_id: 'res-cap-1',
        p_actual_micros: 1_000,
        p_release: false,
      })
    );
    expect(rpc).toHaveBeenNthCalledWith(
      3,
      'emit_merchant_agent_outbox_event',
      expect.objectContaining({
        p_event_type: 'merchant_agent.approval.proposed',
        p_aggregate_id: 'ap-1',
      })
    );
  });

  it('releases Checkpoint 2 spend reservation when capability execution throws', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          allowed: true,
          reservation_id: 'res-cap-2',
          billing_policy: 'baci_funded',
          remaining_micros: 4_999_000,
        },
        error: null,
      })
      .mockResolvedValueOnce({ data: { reconciled: true }, error: null });

    await expect(
      executeCapability(makeCtx(rpc), {
        capabilityId: 'proposePaymentReminder',
        surface: 'admin_assistant',
        execute: async () => {
          throw new Error('downstream_failed');
        },
      })
    ).rejects.toThrow('downstream_failed');

    expect(rpc).toHaveBeenLastCalledWith(
      'reconcile_merchant_agent_spend',
      expect.objectContaining({
        p_reservation_id: 'res-cap-2',
        p_actual_micros: 0,
        p_release: true,
      })
    );
  });

  it('enforces emergency kill-switch via spend RPC even for zero-cost restricted execute capabilities', async () => {
    const rpc = vi.fn().mockResolvedValueOnce({
      data: {
        allowed: false,
        billing_policy: 'baci_funded',
        reason: 'emergency_disabled',
      },
      error: null,
    });
    const execute = vi.fn();

    const result = await executeCapability(makeCtx(rpc), {
      capabilityId: 'changePayoutBank',
      surface: 'admin_interactive',
      stepUpVerifiedAtMs: Date.now() - 1_000,
      execute,
    });

    expect(result).toMatchObject({
      ok: false,
      code: 'EMERGENCY_KILL_SWITCH',
    });
    expect(execute).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith(
      'reserve_merchant_agent_spend',
      expect.objectContaining({
        p_checkpoint: 'capability',
        p_capability_id: 'changePayoutBank',
        p_estimated_micros: 0,
      })
    );
  });

  it('surfaces outboxEmitted:false without returning ok:false (preventing duplicate retries) and reconciles metered actual cost', async () => {
    const rpcOutboxFail = vi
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
      .mockResolvedValueOnce({ data: { reconciled: true }, error: null })
      .mockResolvedValueOnce({ data: null, error: { message: 'outbox down' } });

    const outboxFailRes = await executeCapability(makeCtx(rpcOutboxFail), {
      capabilityId: 'proposePaymentReminder',
      surface: 'admin_assistant',
      resolveActualCostMicros: () => 400,
      outboxEvent: {
        eventType: 'merchant_agent.approval.proposed',
        aggregateType: 'order',
        resolveAggregateId: () => 'ap-3',
        resolvePayload: () => ({}),
      },
      execute: async () => ({ approvalId: 'ap-3' }),
    });
    expect(outboxFailRes).toMatchObject({
      ok: true,
      spendReconciled: true,
      outboxEmitted: false,
      outboxError: 'outbox down',
    });
    expect(rpcOutboxFail).toHaveBeenNthCalledWith(
      2,
      'reconcile_merchant_agent_spend',
      expect.objectContaining({
        p_reservation_id: 'res-cap-3',
        p_actual_micros: 400,
        p_release: false,
      })
    );

    const rpcReconcileFail = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          allowed: true,
          reservation_id: 'res-cap-4',
          billing_policy: 'baci_funded',
          remaining_micros: 4_999_000,
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: null,
        error: { message: 'reconcile err' },
      });

    const reconcileFailRes = await executeCapability(
      makeCtx(rpcReconcileFail),
      {
        capabilityId: 'proposePaymentReminder',
        surface: 'admin_assistant',
        execute: async () => ({ approvalId: 'ap-4' }),
      }
    );
    expect(reconcileFailRes).toMatchObject({
      ok: true,
      spendReconciled: false,
      outboxEmitted: true,
    });
  });

  it('rejects undeclared outbox event types, forged approvals, and already_executed idempotency replays before execute runs', async () => {
    const rpc = vi.fn();
    const execute = vi.fn();

    const undeclared = await executeCapability(makeCtx(rpc), {
      capabilityId: 'proposePaymentReminder',
      surface: 'admin_assistant',
      outboxEvent: {
        eventType: 'finance.payout_bank.changed',
        aggregateType: 'order',
        resolveAggregateId: () => 'ap-1',
        resolvePayload: () => ({}),
      },
      execute,
    });
    expect(undeclared).toMatchObject({
      ok: false,
      code: 'UNDECLARED_OUTBOX_EVENT',
    });
    expect(execute).not.toHaveBeenCalled();

    const rpcForged = vi.fn().mockResolvedValueOnce({
      data: { valid: false, reason: 'not_found' },
      error: null,
    });
    const forged = await executeCapability(makeCtx(rpcForged), {
      capabilityId: 'proposePaymentReminder',
      surface: 'admin_assistant',
      approvalId: '99999999-9999-4999-8999-999999999999',
      approvedCapabilityVersion: 1,
      execute,
    });
    expect(forged).toMatchObject({
      ok: false,
      code: 'APPROVAL_VERIFICATION_FAILED',
    });
    expect(execute).not.toHaveBeenCalled();

    const rpcReplay = vi.fn().mockResolvedValueOnce({
      data: {
        allowed: false,
        reservation_id: 'res-old',
        billing_policy: 'baci_funded',
        reason: 'already_executed',
      },
      error: null,
    });
    const replay = await executeCapability(makeCtx(rpcReplay), {
      capabilityId: 'proposePaymentReminder',
      surface: 'admin_assistant',
      idempotencyKey: 'idem-1',
      execute,
    });
    expect(replay).toMatchObject({
      ok: false,
      code: 'IDEMPOTENT_REPLAY_ALREADY_EXECUTED',
    });
    expect(execute).not.toHaveBeenCalled();
  });
});
