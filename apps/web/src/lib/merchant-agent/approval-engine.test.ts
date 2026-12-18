import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MerchantAgentAuthContext } from './auth-context';

const { sendEmailMock, purgeMock } = vi.hoisted(() => ({
  sendEmailMock: vi.fn(),
  purgeMock: vi.fn(),
}));

vi.mock('./reminder-email-sender', () => ({
  sendMerchantAgentReminderEmail: sendEmailMock,
}));

vi.mock('./cache-purge', () => ({
  reissueMerchantAgentProductCachePurge: purgeMock,
}));

import {
  executeMerchantAgentApproval,
  rejectMerchantAgentApproval,
} from './approval-engine';

const MERCHANT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_ID = '11111111-1111-4111-8111-111111111111';
const APPROVAL_ID = '22222222-2222-4222-8222-222222222222';
const ORDER_ID = '33333333-3333-4333-8333-333333333333';
const IDEM_KEY = '44444444-4444-4444-8444-444444444444';

function makeCtx(
  rpcImpl: (
    fn: string,
    args: Record<string, unknown>
  ) => Promise<{ data: unknown; error: unknown }>,
  orderRow: Record<string, unknown> | null = {
    id: ORDER_ID,
    order_number: 'ORD-100',
    total: 50000,
    amount_paid: 0,
    customer_id: null,
    customer_name: 'Ada Obi',
    customer_email: 'ada@example.test',
    customer_phone: '+2348011111111',
    payment_status: 'unpaid',
    currency: 'NGN',
    tracking_token: 'tok-123',
  },
  queryErrors: {
    orderError?: { message: string } | null;
    itemsError?: { message: string } | null;
  } = {}
): MerchantAgentAuthContext {
  const from = vi.fn((table: string) => {
    if (table === 'orders') {
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: queryErrors.orderError ? null : orderRow,
                error: queryErrors.orderError ?? null,
              }),
            }),
          }),
        }),
      };
    }
    if (table === 'order_items') {
      return {
        select: () => ({
          eq: async () => ({
            data: queryErrors.itemsError
              ? null
              : [{ name: 'Charger', quantity: 1, price: 50000 }],
            error: queryErrors.itemsError ?? null,
          }),
        }),
      };
    }
    return {
      select: () => ({
        eq: () => ({
          order: async () => ({ data: [], error: null }),
        }),
      }),
    };
  });

  return {
    supabase: {
      rpc: vi.fn(rpcImpl),
      from,
    } as unknown as MerchantAgentAuthContext['supabase'],
    userId: USER_ID,
    merchantId: MERCHANT_ID,
    merchantSlug: 'pilot-store',
    businessName: 'Pilot Store',
    access: {
      merchantId: MERCHANT_ID,
      role: 'owner',
      isOwner: true,
      isStaff: false,
      permissions: { full_access: { all: true } },
    },
    merchantMeta: {
      currency: 'NGN',
      supportEmail: 'support@pilot.test',
      emailSenderName: 'Pilot Store',
      taxIdentificationNumber: null,
      cacRcNumber: null,
    },
  };
}

describe('approval-engine', () => {
  beforeEach(() => {
    vi.stubEnv(
      'MERCHANT_AGENT_RPC_SECRET',
      'merchant_agent_test_secret_0123456789abcdef0123456789abcdef'
    );
    sendEmailMock.mockReset();
    purgeMock.mockReset();
  });

  it('reissues idempotent product cache purges on BOTH executed and replayed outcomes', async () => {
    const receipt = {
      toolName: 'adjustProductStockOrPrice',
      productId: 'f1111111-1111-4111-8111-111111111111',
      productName: 'Charger',
      slug: 'charger',
    };

    const ctxExec = makeCtx(async () => ({
      data: { outcome: 'executed', receipt },
      error: null,
    }));
    const res1 = await executeMerchantAgentApproval(ctxExec, {
      approvalId: APPROVAL_ID,
      idempotencyKey: IDEM_KEY,
    });
    expect(res1.status).toBe(200);
    expect(purgeMock).toHaveBeenCalledTimes(1);

    const ctxReplay = makeCtx(async () => ({
      data: { outcome: 'replayed', receipt },
      error: null,
    }));
    const res2 = await executeMerchantAgentApproval(ctxReplay, {
      approvalId: APPROVAL_ID,
      idempotencyKey: IDEM_KEY,
    });
    expect(res2.status).toBe(200);
    expect(res2.body.outcome).toBe('replayed');
    expect(purgeMock).toHaveBeenCalledTimes(2);
  });

  it('aborts ZeptoMail BEFORE transport send and preserves 409 stale_state even when sendEmail catches callback throws', async () => {
    const transportSpy = vi.fn();
    sendEmailMock.mockImplementation(
      async (params: { beforeTransportDispatch?: () => Promise<void> }) => {
        try {
          await params.beforeTransportDispatch?.();
        } catch (err) {
          // Mirror real runZeptoMailTransport which catches callback throws and returns { success: false }.
          return {
            success: false,
            error: err instanceof Error ? err.message : String(err),
          };
        }
        transportSpy();
        return { success: true, messageId: 'msg-never' };
      }
    );

    const ctx = makeCtx(async (fn) => {
      if (fn === 'execute_merchant_agent_db_approval') {
        return {
          data: { outcome: 'requires_reminder_dispatch', order_id: ORDER_ID },
          error: null,
        };
      }
      if (fn === 'begin_merchant_agent_reminder_dispatch') {
        return {
          data: {
            outcome: 'claimed',
            attempt_id: '55555555-5555-4555-8555-555555555555',
            client_reference: `agent-reminder:${APPROVAL_ID}`,
            recipient_email: 'ada@example.test',
          },
          error: null,
        };
      }
      if (fn === 'mark_merchant_agent_reminder_dispatched') {
        return {
          data: {
            admitted: false,
            reason: 'stale_state',
            current_state: { payment_status: 'paid' },
          },
          error: null,
        };
      }
      return { data: {}, error: null };
    });

    const result = await executeMerchantAgentApproval(ctx, {
      approvalId: APPROVAL_ID,
      idempotencyKey: IDEM_KEY,
    });

    expect(transportSpy).not.toHaveBeenCalled();
    expect(result.status).toBe(409);
    expect(result.body.outcome).toBe('stale');
    expect(result.body.errorCode).toBe('STALE_STATE');
    expect(result.body.currentState).toEqual({ payment_status: 'paid' });
  });

  it('keeps definite ZEPTOMAIL_REQUEST_NOT_SENT failures recoverable (502) while treating unknown outcomes as delivery_uncertain (202)', async () => {
    sendEmailMock.mockImplementationOnce(
      async (params: { beforeTransportDispatch?: () => Promise<void> }) => {
        await params.beforeTransportDispatch?.();
        return {
          success: false,
          error: 'Connection refused before send',
          errorCode: 'ZEPTOMAIL_REQUEST_NOT_SENT',
        };
      }
    );

    const completeCalls: Record<string, unknown>[] = [];
    const ctx = makeCtx(async (fn, args) => {
      if (fn === 'execute_merchant_agent_db_approval') {
        return {
          data: { outcome: 'requires_reminder_dispatch', order_id: ORDER_ID },
          error: null,
        };
      }
      if (fn === 'begin_merchant_agent_reminder_dispatch') {
        return {
          data: {
            outcome: 'claimed',
            attempt_id: '55555555-5555-4555-8555-555555555555',
            client_reference: `agent-reminder:${APPROVAL_ID}`,
            recipient_email: 'ada@example.test',
          },
          error: null,
        };
      }
      if (fn === 'mark_merchant_agent_reminder_dispatched') {
        return { data: { admitted: true }, error: null };
      }
      if (fn === 'complete_merchant_agent_reminder_dispatch') {
        completeCalls.push(args);
        return { data: { outcome: args.p_outcome }, error: null };
      }
      return { data: {}, error: null };
    });

    const preSendFail = await executeMerchantAgentApproval(ctx, {
      approvalId: APPROVAL_ID,
      idempotencyKey: IDEM_KEY,
    });
    expect(preSendFail.status).toBe(502);
    expect(preSendFail.body.errorCode).toBe('EMAIL_SEND_FAILED');
    expect(completeCalls[0]?.p_outcome).toBe('failed_before_dispatch');
  });

  it('marks delivery_uncertain and never resends when provider fails after transport admission', async () => {
    sendEmailMock.mockImplementation(
      async (params: { beforeTransportDispatch?: () => Promise<void> }) => {
        await params.beforeTransportDispatch?.();
        throw new Error('socket hang up after request sent');
      }
    );

    const completeCalls: Record<string, unknown>[] = [];
    const ctx = makeCtx(async (fn, args) => {
      if (fn === 'execute_merchant_agent_db_approval') {
        return {
          data: { outcome: 'requires_reminder_dispatch', order_id: ORDER_ID },
          error: null,
        };
      }
      if (fn === 'begin_merchant_agent_reminder_dispatch') {
        return {
          data: {
            outcome: 'claimed',
            attempt_id: '55555555-5555-4555-8555-555555555555',
            client_reference: `agent-reminder:${APPROVAL_ID}`,
            recipient_email: 'ada@example.test',
          },
          error: null,
        };
      }
      if (fn === 'mark_merchant_agent_reminder_dispatched') {
        return { data: { admitted: true }, error: null };
      }
      if (fn === 'complete_merchant_agent_reminder_dispatch') {
        completeCalls.push(args);
        return { data: { outcome: 'delivery_uncertain' }, error: null };
      }
      return { data: {}, error: null };
    });

    const result = await executeMerchantAgentApproval(ctx, {
      approvalId: APPROVAL_ID,
      idempotencyKey: IDEM_KEY,
    });

    expect(result.status).toBe(202);
    expect(result.body.outcome).toBe('delivery_uncertain');
    expect(completeCalls).toHaveLength(1);
    expect(completeCalls[0]?.p_outcome).toBe('delivery_uncertain');
  });

  it('returns 503 when reminder order or item queries fail instead of 404 or silent empty items', async () => {
    const ctxOrderErr = makeCtx(
      async () => ({
        data: { outcome: 'requires_reminder_dispatch', order_id: ORDER_ID },
        error: null,
      }),
      undefined,
      { orderError: { message: 'connection reset' } }
    );
    const res1 = await executeMerchantAgentApproval(ctxOrderErr, {
      approvalId: APPROVAL_ID,
      idempotencyKey: IDEM_KEY,
    });
    expect(res1.status).toBe(503);
    expect(res1.body.errorCode).toBe('REMINDER_CONTEXT_LOAD_FAILED');

    const ctxItemsErr = makeCtx(
      async () => ({
        data: { outcome: 'requires_reminder_dispatch', order_id: ORDER_ID },
        error: null,
      }),
      undefined,
      { itemsError: { message: 'order_items timeout' } }
    );
    const res2 = await executeMerchantAgentApproval(ctxItemsErr, {
      approvalId: APPROVAL_ID,
      idempotencyKey: IDEM_KEY,
    });
    expect(res2.status).toBe(503);
    expect(res2.body.errorCode).toBe('REMINDER_CONTEXT_LOAD_FAILED');
  });

  it('distinguishes admission RPC error from claim rejection and reconciles before returning 503', async () => {
    sendEmailMock.mockImplementation(
      async (params: { beforeTransportDispatch?: () => Promise<void> }) => {
        try {
          await params.beforeTransportDispatch?.();
        } catch (err) {
          return {
            success: false,
            error: err instanceof Error ? err.message : 'aborted',
          };
        }
        return { success: true, messageId: 'should-not-send' };
      }
    );
    const completeCalls: Record<string, unknown>[] = [];
    const ctx = makeCtx(async (fn, args) => {
      if (fn === 'execute_merchant_agent_db_approval') {
        return {
          data: { outcome: 'requires_reminder_dispatch', order_id: ORDER_ID },
          error: null,
        };
      }
      if (fn === 'begin_merchant_agent_reminder_dispatch') {
        return {
          data: {
            outcome: 'claimed',
            attempt_id: '55555555-5555-4555-8555-555555555555',
            client_reference: `agent-reminder:${APPROVAL_ID}`,
            recipient_email: 'ada@example.test',
          },
          error: null,
        };
      }
      if (fn === 'mark_merchant_agent_reminder_dispatched') {
        return { data: null, error: { message: 'statement timeout' } };
      }
      if (fn === 'complete_merchant_agent_reminder_dispatch') {
        completeCalls.push(args);
        return { data: { outcome: 'failed_before_dispatch' }, error: null };
      }
      return { data: {}, error: null };
    });

    const res = await executeMerchantAgentApproval(ctx, {
      approvalId: APPROVAL_ID,
      idempotencyKey: IDEM_KEY,
    });
    expect(res.status).toBe(503);
    expect(res.body.errorCode).toBe('ADMISSION_UNCONFIRMED');
    expect(completeCalls).toHaveLength(1);
    expect(completeCalls[0]?.p_outcome).toBe('failed_before_dispatch');
  });

  it('returns 202 delivery_uncertain instead of 200 executed when acceptance completion fails', async () => {
    sendEmailMock.mockImplementation(
      async (params: { beforeTransportDispatch?: () => Promise<void> }) => {
        await params.beforeTransportDispatch?.();
        return { success: true, messageId: 'zepto-msg-99' };
      }
    );

    const ctx = makeCtx(async (fn) => {
      if (fn === 'execute_merchant_agent_db_approval') {
        return {
          data: { outcome: 'requires_reminder_dispatch', order_id: ORDER_ID },
          error: null,
        };
      }
      if (fn === 'begin_merchant_agent_reminder_dispatch') {
        return {
          data: {
            outcome: 'claimed',
            attempt_id: '55555555-5555-4555-8555-555555555555',
            client_reference: `agent-reminder:${APPROVAL_ID}`,
            recipient_email: 'ada@example.test',
          },
          error: null,
        };
      }
      if (fn === 'mark_merchant_agent_reminder_dispatched') {
        return { data: { admitted: true }, error: null };
      }
      if (fn === 'complete_merchant_agent_reminder_dispatch') {
        return { data: null, error: { message: 'db write lost' } };
      }
      return { data: {}, error: null };
    });

    const res = await executeMerchantAgentApproval(ctx, {
      approvalId: APPROVAL_ID,
      idempotencyKey: IDEM_KEY,
    });
    expect(res.status).toBe(202);
    expect(res.body.outcome).toBe('delivery_uncertain');
    expect(res.body.errorCode).toBe('COMPLETION_UNCONFIRMED');
  });

  it('returns saved reminder replay receipt directly without querying live order tables', async () => {
    const savedReceipt = {
      toolName: 'sendPaymentReminder',
      orderId: ORDER_ID,
      orderNumber: 'ORD-100',
      channel: 'email',
      paymentLink: 'https://pilot.test/pay/100',
      whatsappShareUrl: 'https://wa.me/2348011111111?text=Reminder',
    };
    const ctx = makeCtx(
      async () => ({
        data: { outcome: 'replayed', receipt: savedReceipt },
        error: null,
      }),
      null,
      { orderError: { message: 'live order db down' } }
    );

    const res = await executeMerchantAgentApproval(ctx, {
      approvalId: APPROVAL_ID,
      idempotencyKey: IDEM_KEY,
    });
    expect(res.status).toBe(200);
    expect(res.body.outcome).toBe('replayed');
    expect(res.body.paymentLink).toBe('https://pilot.test/pay/100');
    expect(res.body.whatsappShareUrl).toBe(
      'https://wa.me/2348011111111?text=Reminder'
    );
  });

  it('does not mark an unsent WhatsApp-only reminder as accepted when customer email is absent', async () => {
    const rpcCalls: Array<{ fn: string; args?: Record<string, unknown> }> = [];
    const ctx = makeCtx(async (fn, args) => {
      rpcCalls.push({ fn, args });
      if (fn === 'execute_merchant_agent_db_approval') {
        return {
          data: { outcome: 'requires_reminder_dispatch', order_id: ORDER_ID },
          error: null,
        };
      }
      if (fn === 'begin_merchant_agent_reminder_dispatch') {
        return {
          data: {
            outcome: 'claimed',
            attempt_id: '55555555-5555-4555-8555-555555555555',
            client_reference: `agent-reminder:${APPROVAL_ID}`,
            recipient_email: null,
          },
          error: null,
        };
      }
      if (fn === 'complete_merchant_agent_reminder_dispatch') {
        return { data: { outcome: 'failed_before_dispatch' }, error: null };
      }
      return { data: {}, error: null };
    });

    const res = await executeMerchantAgentApproval(ctx, {
      approvalId: APPROVAL_ID,
      idempotencyKey: IDEM_KEY,
    });
    expect(res.status).toBe(400);
    expect(res.body.outcome).toBe('invalid_operation');
    expect(res.body.errorCode).toBe('WHATSAPP_MANUAL_SHARE_ONLY');
    expect(res.body.whatsappShareUrl).toContain('wa.me/');
    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(
      rpcCalls.some((c) => c.fn === 'mark_merchant_agent_reminder_dispatched')
    ).toBe(false);
    const completeCall = rpcCalls.find(
      (c) => c.fn === 'complete_merchant_agent_reminder_dispatch'
    );
    expect(completeCall?.args?.p_outcome).toBe('failed_before_dispatch');
  });

  it('signs fresh server proof on rejectMerchantAgentApproval', async () => {
    const rpcSpy = vi.fn(async () => ({
      data: { outcome: 'rejected' },
      error: null,
    }));
    const ctx = makeCtx(rpcSpy);

    const res = await rejectMerchantAgentApproval(ctx, APPROVAL_ID);
    expect(res.status).toBe(200);
    expect(res.body.outcome).toBe('rejected');
    expect(rpcSpy).toHaveBeenCalledWith(
      'reject_merchant_agent_approval',
      expect.objectContaining({
        p_approval_id: APPROVAL_ID,
        p_merchant_id: MERCHANT_ID,
        p_server_proof: expect.objectContaining({
          action: 'reject_approval',
          version: 'merchant-agent-rpc-proof:v1',
        }),
      })
    );
  });

  it('dispatches reminder emails via admin-free reminder sender without service-role merchantId/auditContext', async () => {
    sendEmailMock.mockImplementation(
      async (params: { beforeTransportDispatch?: () => Promise<void> }) => {
        await params.beforeTransportDispatch?.();
        return { success: true, messageId: 'zepto-msg-1' };
      }
    );

    const ctx = makeCtx(async (fn) => {
      if (fn === 'execute_merchant_agent_db_approval') {
        return {
          data: { outcome: 'requires_reminder_dispatch', order_id: ORDER_ID },
          error: null,
        };
      }
      if (fn === 'begin_merchant_agent_reminder_dispatch') {
        return {
          data: {
            outcome: 'claimed',
            attempt_id: '55555555-5555-4555-8555-555555555555',
            client_reference: `agent-reminder:${APPROVAL_ID}`,
            recipient_email: 'ada@example.com',
          },
          error: null,
        };
      }
      if (fn === 'mark_merchant_agent_reminder_dispatched') {
        return { data: { admitted: true }, error: null };
      }
      if (fn === 'complete_merchant_agent_reminder_dispatch') {
        return {
          data: { outcome: 'executed', receipt: { orderId: ORDER_ID } },
          error: null,
        };
      }
      return { data: {}, error: null };
    });

    const res = await executeMerchantAgentApproval(ctx, {
      approvalId: APPROVAL_ID,
      idempotencyKey: IDEM_KEY,
    });

    expect(res.status).toBe(200);
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    const sendArgs = sendEmailMock.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(sendArgs.to).toBe('ada@example.com');
    expect(sendArgs).not.toHaveProperty('merchantId');
    expect(sendArgs).not.toHaveProperty('auditContext');
  });
});
