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

describe('executeCapability (approvals, deadlines & post-commit)', () => {
  beforeEach(() => {
    vi.stubEnv(
      'MERCHANT_AGENT_RPC_SECRET',
      'merchant_agent_test_secret_0123456789abcdef0123456789abcdef'
    );
  });

  it('atomically consumes approval + emits outbox, reconciles BYOK at 0 micros, redacts PII, and releases approval to pending on transient spend denial', async () => {
    const rpcTransient = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          claimed: true,
          approval_id: 'ap-retry',
          lease_token: 'lease-retry',
          capability_version: 1,
          args_json: { orderId: 'ord-1' },
          args_hash: 'h-1',
          expected_state_json: {},
        },
        error: null,
      })
      .mockResolvedValueOnce({ data: null, error: { message: 'db timeout' } })
      .mockResolvedValueOnce({ data: { finalized: true }, error: null });

    const deniedRes = await executeCapability(makeCtx(rpcTransient), {
      capabilityId: 'proposePaymentReminder',
      surface: 'admin_assistant',
      approvalId: 'ap-retry',
      approvedCapabilityVersion: 1,
      expectedArgsHash: 'h-1',
      outboxEvent: REMINDER_OUTBOX,
      execute: async () => ({ approvalId: 'ap-retry' }),
    });
    expect(deniedRes).toMatchObject({
      ok: false,
      code: 'SPEND_CHECK_UNAVAILABLE',
    });
    expect(rpcTransient).toHaveBeenNthCalledWith(
      3,
      'finalize_merchant_agent_approval_for_gateway',
      expect.objectContaining({ p_outcome: 'pending' })
    );

    const rpcByok = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          claimed: true,
          approval_id: 'ap-byok',
          lease_token: 'lease-byok',
          capability_version: 1,
          args_json: { orderId: 'ord-byok' },
          args_hash: 'h-byok',
          expected_state_json: {},
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: {
          allowed: true,
          reservation_id: 'res-byok',
          billing_policy: 'merchant_funded',
          reserved_micros: 0,
          remaining_micros: 5_000_000,
        },
        error: null,
      })
      .mockResolvedValueOnce({ data: { reconciled: true }, error: null })
      .mockResolvedValueOnce({ data: { finalized: true }, error: null });

    const res = await executeCapability<{
      approvalId: string;
      customerEmail: string;
    }>(makeCtx(rpcByok, { scopedOAuthVerified: true, byokVerified: true }), {
      capabilityId: 'proposePaymentReminder',
      surface: 'external_mcp',
      approvalId: 'ap-byok',
      approvedCapabilityVersion: 1,
      expectedArgsHash: 'h-byok',
      resolveActualCostMicros: () => 1_000,
      outboxEvent: {
        eventType: 'merchant_agent.approval.proposed',
        aggregateType: 'order',
        resolveAggregateId: (r) => r.approvalId,
        resolvePayload: (r) => ({
          approvalId: r.approvalId,
          customerEmail: r.customerEmail,
        }),
      },
      execute: async (_desc, execCtx) => {
        expect(execCtx.claimedApproval?.args).toEqual({ orderId: 'ord-byok' });
        return { approvalId: 'ap-byok', customerEmail: 'ada@example.com' };
      },
    });

    expect(res).toMatchObject({
      ok: true,
      spendReconciled: true,
      outboxEmitted: true,
      data: { approvalId: 'ap-byok', customerEmail: '[REDACTED]' },
    });
    expect(rpcByok).toHaveBeenNthCalledWith(
      3,
      'reconcile_merchant_agent_spend',
      expect.objectContaining({ p_actual_micros: 0 })
    );
    expect(rpcByok).toHaveBeenNthCalledWith(
      4,
      'finalize_merchant_agent_approval_for_gateway',
      expect.objectContaining({
        p_outcome: 'consumed',
        p_outbox: expect.objectContaining({
          event_type: 'merchant_agent.approval.proposed',
          payload: { approvalId: 'ap-byok', customerEmail: '[REDACTED]' },
        }),
      })
    );
  });

  it('guards throwing resolveActualCostMicros and enforces claimed execution lease deadlines via delivery_uncertain', async () => {
    // 1. Throwing resolveActualCostMicros post-commit
    const rpcCostThrow = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          claimed: true,
          approval_id: 'ap-cost-throw',
          lease_token: 'lease-cost-throw',
          capability_version: 1,
          args_json: {},
          args_hash: 'h-ct',
          expected_state_json: {},
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: {
          allowed: true,
          reservation_id: 'res-ct',
          billing_policy: 'baci_funded',
          reserved_micros: 1000,
          remaining_micros: 4_999_000,
        },
        error: null,
      })
      .mockResolvedValueOnce({ data: { reconciled: true }, error: null })
      .mockResolvedValueOnce({ data: { finalized: true }, error: null });

    const costRes = await executeCapability(makeCtx(rpcCostThrow), {
      capabilityId: 'proposePaymentReminder',
      surface: 'admin_assistant',
      approvalId: 'ap-cost-throw',
      approvedCapabilityVersion: 1,
      expectedArgsHash: 'h-ct',
      resolveActualCostMicros: () => {
        throw new Error('cost_resolver_boom');
      },
      outboxEvent: REMINDER_OUTBOX,
      execute: async () => ({ approvalId: 'ap-cost-throw' }),
    });
    expect(costRes).toMatchObject({
      ok: false,
      code: 'POST_COMMIT_FINALIZATION_FAILED',
    });
    expect(rpcCostThrow).toHaveBeenNthCalledWith(
      3,
      'reconcile_merchant_agent_spend',
      expect.objectContaining({ p_actual_micros: 1000 })
    );
    expect(rpcCostThrow).toHaveBeenNthCalledWith(
      4,
      'finalize_merchant_agent_approval_for_gateway',
      expect.objectContaining({
        p_outcome: 'delivery_uncertain',
        p_lease_token: 'lease-cost-throw',
      })
    );

    // 2. Claimed handler exceeding lease deadline aborts signal and marks delivery_uncertain
    const rpcTimeout = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          claimed: true,
          approval_id: 'ap-timeout',
          lease_token: 'lease-timeout',
          capability_version: 1,
          args_json: {},
          args_hash: 'h-to',
          expected_state_json: {},
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: {
          allowed: true,
          reservation_id: 'res-to',
          billing_policy: 'baci_funded',
          reserved_micros: 1000,
          remaining_micros: 4_999_000,
        },
        error: null,
      })
      .mockResolvedValueOnce({ data: { finalized: true }, error: null })
      .mockResolvedValueOnce({ data: { reconciled: true }, error: null });

    let capturedSignal: AbortSignal | undefined;
    const timeoutRes = await executeCapability(makeCtx(rpcTimeout), {
      capabilityId: 'proposePaymentReminder',
      surface: 'admin_assistant',
      approvalId: 'ap-timeout',
      approvedCapabilityVersion: 1,
      expectedArgsHash: 'h-to',
      executionDeadlineMs: 15,
      outboxEvent: REMINDER_OUTBOX,
      execute: async (_desc, execCtx) => {
        capturedSignal = execCtx.signal;
        return await new Promise((resolve) =>
          setTimeout(() => resolve({ approvalId: 'ap-timeout' }), 200)
        );
      },
    });
    expect(timeoutRes).toMatchObject({
      ok: false,
      code: 'EXECUTION_DEADLINE_EXCEEDED',
    });
    expect(capturedSignal?.aborted).toBe(true);
    expect(rpcTimeout).toHaveBeenNthCalledWith(
      3,
      'finalize_merchant_agent_approval_for_gateway',
      expect.objectContaining({
        p_outcome: 'delivery_uncertain',
        p_lease_token: 'lease-timeout',
      })
    );
  });

  it('binds args hash gateway-side, enforces deadlines on unclaimed client_key calls, and cleans up if onSideEffectStarted throws', async () => {
    // 1. Mismatched args vs expectedArgsHash rejected before execute
    const rpcUnused = vi.fn();
    const executeUnused = vi.fn();
    const mismatchRes = await executeCapability(makeCtx(rpcUnused), {
      capabilityId: 'proposePaymentReminder',
      surface: 'admin_assistant',
      approvalId: 'ap-mismatch',
      approvedCapabilityVersion: 1,
      args: { orderId: 'ord-tampered' },
      expectedArgsHash: 'different-hash',
      outboxEvent: REMINDER_OUTBOX,
      execute: executeUnused,
    });
    expect(mismatchRes).toMatchObject({
      ok: false,
      code: 'APPROVAL_ARGS_MISMATCH',
    });
    expect(executeUnused).not.toHaveBeenCalled();

    // 2. Unclaimed client_key execution exceeding deadline aborts signal and reconciles spend (locking idempotency)
    const rpcUnclaimedTimeout = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          allowed: true,
          reservation_id: 'res-payout-timeout',
          billing_policy: 'baci_funded',
          reserved_micros: 0,
          remaining_micros: 5_000_000,
        },
        error: null,
      })
      .mockResolvedValueOnce({ data: { reconciled: true }, error: null });

    let payoutSignal: AbortSignal | undefined;
    const payoutTimeout = await executeCapability(
      makeCtx(rpcUnclaimedTimeout, {
        stepUpVerifiedAtMs: Date.now() - 1_000,
        humanInteractiveVerified: true,
      }),
      {
        capabilityId: 'changePayoutBank',
        surface: 'admin_interactive',
        idempotencyKey: 'idem-payout-timeout',
        executionDeadlineMs: 15,
        outboxEvent: PAYOUT_OUTBOX,
        execute: async (_desc, execCtx) => {
          payoutSignal = execCtx.signal;
          return await new Promise((resolve) =>
            setTimeout(() => resolve({ bankAccountId: 'b-1' }), 200)
          );
        },
      }
    );
    expect(payoutTimeout).toMatchObject({
      ok: false,
      code: 'EXECUTION_DEADLINE_EXCEEDED',
    });
    expect(payoutSignal?.aborted).toBe(true);
    expect(rpcUnclaimedTimeout).toHaveBeenNthCalledWith(
      2,
      'reconcile_merchant_agent_spend',
      expect.objectContaining({
        p_reservation_id: 'res-payout-timeout',
        p_release: false,
      })
    );

    // 3. Throwing onSideEffectStarted returns claimed approval to pending and releases spend
    const rpcCbThrow = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          claimed: true,
          approval_id: 'ap-cb',
          lease_token: 'lease-cb',
          capability_version: 1,
          args_json: { orderId: 'ord-cb' },
          args_hash: 'h-cb',
          expected_state_json: {},
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: {
          allowed: true,
          reservation_id: 'res-cb',
          billing_policy: 'baci_funded',
          reserved_micros: 1000,
          remaining_micros: 4_999_000,
        },
        error: null,
      })
      .mockResolvedValueOnce({ data: { finalized: true }, error: null })
      .mockResolvedValueOnce({ data: { reconciled: true }, error: null });

    await expect(
      executeCapability(makeCtx(rpcCbThrow), {
        capabilityId: 'proposePaymentReminder',
        surface: 'admin_assistant',
        approvalId: 'ap-cb',
        approvedCapabilityVersion: 1,
        expectedArgsHash: 'h-cb',
        onSideEffectStarted: () => {
          throw new Error('signal_cb_boom');
        },
        outboxEvent: REMINDER_OUTBOX,
        execute: executeUnused,
      })
    ).rejects.toThrow('signal_cb_boom');

    expect(executeUnused).not.toHaveBeenCalled();
    expect(rpcCbThrow).toHaveBeenNthCalledWith(
      3,
      'finalize_merchant_agent_approval_for_gateway',
      expect.objectContaining({
        p_outcome: 'pending',
        p_lease_token: 'lease-cb',
      })
    );
    expect(rpcCbThrow).toHaveBeenNthCalledWith(
      4,
      'reconcile_merchant_agent_spend',
      expect.objectContaining({ p_reservation_id: 'res-cb', p_release: true })
    );

    // 4. Foreign branchId rejected with BRANCH_NOT_OWNED before read or write executes
    const foreignBranchCtx: MerchantAgentAuthContext = {
      ...makeCtx(rpcUnused),
      supabase: {
        rpc: rpcUnused,
        from: () => ({
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: null, error: null }),
              }),
            }),
          }),
        }),
      } as unknown as MerchantAgentAuthContext['supabase'],
    };
    expect(
      await executeCapability(foreignBranchCtx, {
        capabilityId: 'listOrders',
        surface: 'admin_assistant',
        branchId: '77777777-7777-4777-8777-777777777777',
        execute: executeUnused,
      })
    ).toMatchObject({ ok: false, code: 'BRANCH_NOT_OWNED' });
    expect(
      await executeCapability(foreignBranchCtx, {
        capabilityId: 'proposePaymentReminder',
        surface: 'admin_assistant',
        branchId: '77777777-7777-4777-8777-777777777777',
        outboxEvent: REMINDER_OUTBOX,
        execute: executeUnused,
      })
    ).toMatchObject({ ok: false, code: 'BRANCH_NOT_OWNED' });
    expect(executeUnused).not.toHaveBeenCalled();

    // 5. Client-key execution throwing preserves idempotency lock (release=false)
    const rpcClientKeyThrow = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          allowed: true,
          reservation_id: 'res-payout-err',
          billing_policy: 'baci_funded',
          reserved_micros: 0,
          remaining_micros: 5_000_000,
        },
        error: null,
      })
      .mockResolvedValueOnce({ data: { reconciled: true }, error: null });

    await expect(
      executeCapability(
        makeCtx(rpcClientKeyThrow, {
          stepUpVerifiedAtMs: Date.now() - 1_000,
          humanInteractiveVerified: true,
        }),
        {
          capabilityId: 'changePayoutBank',
          surface: 'admin_interactive',
          idempotencyKey: 'idem-payout-err',
          outboxEvent: PAYOUT_OUTBOX,
          execute: async () => {
            throw new Error('network_drop_after_commit');
          },
        }
      )
    ).rejects.toThrow('network_drop_after_commit');
    expect(rpcClientKeyThrow).toHaveBeenNthCalledWith(
      2,
      'reconcile_merchant_agent_spend',
      expect.objectContaining({
        p_reservation_id: 'res-payout-err',
        p_release: false,
      })
    );

    // 6. Claimed approval state drift marks approval stale before execute runs
    const rpcStale = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          claimed: true,
          approval_id: 'ap-stale',
          lease_token: 'lease-stale',
          capability_version: 1,
          args_json: { orderId: 'ord-1' },
          args_hash: 'h-stale',
          expected_state_json: { paymentStatus: 'unpaid' },
        },
        error: null,
      })
      .mockResolvedValueOnce({ data: { finalized: true }, error: null });

    const staleRes = await executeCapability(makeCtx(rpcStale), {
      capabilityId: 'proposePaymentReminder',
      surface: 'admin_assistant',
      approvalId: 'ap-stale',
      approvedCapabilityVersion: 1,
      expectedArgsHash: 'h-stale',
      verifyExpectedState: async () => false,
      outboxEvent: REMINDER_OUTBOX,
      execute: executeUnused,
    });
    expect(staleRes).toMatchObject({ ok: false, code: 'APPROVAL_STATE_STALE' });
    expect(executeUnused).not.toHaveBeenCalled();
    expect(rpcStale).toHaveBeenNthCalledWith(
      2,
      'finalize_merchant_agent_approval_for_gateway',
      expect.objectContaining({
        p_outcome: 'stale',
        p_lease_token: 'lease-stale',
      })
    );

    // 7. manage_inventory-only staff cannot bypass price RBAC by omitting request.args
    const rpcPriceBypass = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          claimed: true,
          approval_id: 'ap-price',
          lease_token: 'lease-price',
          capability_version: 1,
          args_json: { productId: 'prod-1', newPrice: 120_000 },
          args_hash: 'h-price',
          expected_state_json: {},
        },
        error: null,
      })
      .mockResolvedValueOnce({ data: { finalized: true }, error: null });
    const invOnlyCtx: MerchantAgentAuthContext = {
      ...makeCtx(rpcPriceBypass),
      access: {
        merchantId: '22222222-2222-4222-8222-222222222222',
        role: 'staff',
        isOwner: false,
        isStaff: true,
        permissions: { products: { manage_inventory: true } },
      },
    };
    const bypassRes = await executeCapability(invOnlyCtx, {
      capabilityId: 'proposeProductStockOrPriceAdjustment',
      surface: 'admin_assistant',
      approvalId: 'ap-price',
      approvedCapabilityVersion: 1,
      expectedArgsHash: 'h-price',
      outboxEvent: {
        eventType: 'merchant_agent.approval.proposed',
        aggregateType: 'product',
        resolveAggregateId: () => 'prod-1',
        resolvePayload: () => ({}),
      },
      execute: executeUnused,
    });
    expect(bypassRes).toMatchObject({
      ok: false,
      code: 'INSUFFICIENT_PERMISSION',
    });
    expect(executeUnused).not.toHaveBeenCalled();
    expect(rpcPriceBypass).toHaveBeenNthCalledWith(
      2,
      'finalize_merchant_agent_approval_for_gateway',
      expect.objectContaining({
        p_outcome: 'pending',
        p_lease_token: 'lease-price',
      })
    );

    // 8. Throwing verifyExpectedState releases claimed approval back to pending
    const rpcVerifyThrow = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          claimed: true,
          approval_id: 'ap-vthrow',
          lease_token: 'lease-vthrow',
          capability_version: 1,
          args_json: { orderId: 'ord-1' },
          args_hash: 'h-vt',
          expected_state_json: {},
        },
        error: null,
      })
      .mockResolvedValueOnce({ data: { finalized: true }, error: null });

    await expect(
      executeCapability(makeCtx(rpcVerifyThrow), {
        capabilityId: 'proposePaymentReminder',
        surface: 'admin_assistant',
        approvalId: 'ap-vthrow',
        approvedCapabilityVersion: 1,
        expectedArgsHash: 'h-vt',
        verifyExpectedState: async () => {
          throw new Error('state_check_db_down');
        },
        outboxEvent: REMINDER_OUTBOX,
        execute: executeUnused,
      })
    ).rejects.toThrow('state_check_db_down');
    expect(rpcVerifyThrow).toHaveBeenNthCalledWith(
      2,
      'finalize_merchant_agent_approval_for_gateway',
      expect.objectContaining({
        p_outcome: 'pending',
        p_lease_token: 'lease-vthrow',
      })
    );

    // 9. Foreign branchId embedded ONLY inside sealed claimedApproval.args is rejected
    const rpcEmbeddedBranch = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          claimed: true,
          approval_id: 'ap-branch-emb',
          lease_token: 'lease-be',
          capability_version: 1,
          args_json: {
            orderId: 'ord-1',
            branchId: '88888888-8888-4888-8888-888888888888',
          },
          args_hash: 'h-be',
          expected_state_json: {},
        },
        error: null,
      })
      .mockResolvedValueOnce({ data: { finalized: true }, error: null });
    const embBranchCtx: MerchantAgentAuthContext = {
      ...makeCtx(rpcEmbeddedBranch),
      supabase: {
        rpc: rpcEmbeddedBranch,
        from: () => ({
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: null, error: null }),
              }),
            }),
          }),
        }),
      } as unknown as MerchantAgentAuthContext['supabase'],
    };
    const embRes = await executeCapability(embBranchCtx, {
      capabilityId: 'proposePaymentReminder',
      surface: 'admin_assistant',
      approvalId: 'ap-branch-emb',
      approvedCapabilityVersion: 1,
      expectedArgsHash: 'h-be',
      outboxEvent: REMINDER_OUTBOX,
      execute: executeUnused,
    });
    expect(embRes).toMatchObject({ ok: false, code: 'BRANCH_NOT_OWNED' });
    expect(executeUnused).not.toHaveBeenCalled();

    // 10. Handler throwing AFTER markSideEffectCommitted marks delivery_uncertain and locks spend
    const rpcCommittedThrow = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          claimed: true,
          approval_id: 'ap-commit-throw',
          lease_token: 'lease-ct2',
          capability_version: 1,
          args_json: { orderId: 'ord-1' },
          args_hash: 'h-ct2',
          expected_state_json: {},
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: {
          allowed: true,
          reservation_id: 'res-ct2',
          billing_policy: 'baci_funded',
          reserved_micros: 1000,
          remaining_micros: 4_999_000,
        },
        error: null,
      })
      .mockResolvedValueOnce({ data: { finalized: true }, error: null })
      .mockResolvedValueOnce({ data: { reconciled: true }, error: null });

    await expect(
      executeCapability(makeCtx(rpcCommittedThrow), {
        capabilityId: 'proposePaymentReminder',
        surface: 'admin_assistant',
        approvalId: 'ap-commit-throw',
        approvedCapabilityVersion: 1,
        expectedArgsHash: 'h-ct2',
        outboxEvent: REMINDER_OUTBOX,
        execute: async (_desc, execCtx) => {
          execCtx.markSideEffectCommitted();
          throw new Error('post_commit_boom');
        },
      })
    ).rejects.toThrow('post_commit_boom');
    expect(rpcCommittedThrow).toHaveBeenNthCalledWith(
      3,
      'finalize_merchant_agent_approval_for_gateway',
      expect.objectContaining({
        p_outcome: 'delivery_uncertain',
        p_lease_token: 'lease-ct2',
      })
    );
    expect(rpcCommittedThrow).toHaveBeenNthCalledWith(
      4,
      'reconcile_merchant_agent_spend',
      expect.objectContaining({
        p_reservation_id: 'res-ct2',
        p_release: false,
      })
    );

    // 11. Divergent request.branchId vs embedded sealed args branchId is rejected
    const rpcDivBranch = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          claimed: true,
          approval_id: 'ap-div-branch',
          lease_token: 'lease-div',
          capability_version: 1,
          args_json: {
            orderId: 'ord-1',
            branchId: '88888888-8888-4888-8888-888888888888',
          },
          args_hash: 'h-div',
          expected_state_json: {},
        },
        error: null,
      })
      .mockResolvedValueOnce({ data: { finalized: true }, error: null });
    const ownedBranchCtx: MerchantAgentAuthContext = {
      ...makeCtx(rpcDivBranch),
      supabase: {
        rpc: rpcDivBranch,
        from: () => ({
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { id: '77777777-7777-4777-8777-777777777777' },
                  error: null,
                }),
              }),
            }),
          }),
        }),
      } as unknown as MerchantAgentAuthContext['supabase'],
    };
    const divRes = await executeCapability(ownedBranchCtx, {
      capabilityId: 'proposePaymentReminder',
      surface: 'admin_assistant',
      branchId: '77777777-7777-4777-8777-777777777777',
      approvalId: 'ap-div-branch',
      approvedCapabilityVersion: 1,
      expectedArgsHash: 'h-div',
      outboxEvent: REMINDER_OUTBOX,
      execute: executeUnused,
    });
    expect(divRes).toMatchObject({ ok: false, code: 'INVALID_BRANCH_ID' });
    expect(executeUnused).not.toHaveBeenCalled();
  });
});
