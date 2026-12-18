import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MerchantAgentAuthContext } from './auth-context';
import {
  DispatchAdmissionRejectedError,
  finalizeReminderAcceptance,
  handleReminderDispatchError,
  ReminderTransportFailureError,
} from './reminder-dispatch-helpers';
import type { ReminderOrderContext } from './reminder-payload';

const ORDER_CTX: ReminderOrderContext = {
  orderId: '11111111-1111-4111-8111-111111111111',
  orderNumber: 'ORD-99',
  customerId: '44444444-4444-4444-8444-444444444444',
  customerName: 'Ada',
  customerEmail: 'ada@example.com',
  customerPhone: '08012345678',
  items: [],
  total: 10000,
  amountPaid: 0,
  balanceDue: 10000,
  currency: 'NGN',
  paymentLink: 'https://pilot.usebaci.com/pay/ORD-99',
  whatsappShareUrl: 'https://wa.me/2348012345678',
  merchantUrl: 'https://pilot.usebaci.com',
  dvaSummary: null,
};

function makeCtx(
  rpcImpl: () => Promise<{ data: unknown; error: unknown }>
): MerchantAgentAuthContext {
  return {
    supabase: {
      rpc: vi.fn(rpcImpl),
    } as unknown as MerchantAgentAuthContext['supabase'],
    userId: '22222222-2222-4222-8222-222222222222',
    merchantId: '33333333-3333-4333-8333-333333333333',
    merchantSlug: 'pilot',
    businessName: 'Pilot',
    access: {
      merchantId: '33333333-3333-4333-8333-333333333333',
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

describe('reminder-dispatch-helpers', () => {
  beforeEach(() => {
    vi.stubEnv(
      'MERCHANT_AGENT_RPC_SECRET',
      'merchant_agent_test_secret_0123456789abcdef0123456789abcdef'
    );
  });

  it('maps stale admission rejections to 409 and uncertain transport failures to 202', async () => {
    const stale = await handleReminderDispatchError(
      makeCtx(async () => ({ data: {}, error: null })),
      {
        approvalId: 'a-1',
        attemptId: 'att-1',
        orderCtx: ORDER_CTX,
        activeErr: new DispatchAdmissionRejectedError('stale_state', {
          payment_status: 'paid',
        }),
        transportAdmitted: false,
      }
    );
    expect(stale.status).toBe(409);
    expect(stale.body.outcome).toBe('stale');

    const uncertain = await handleReminderDispatchError(
      makeCtx(async () => ({
        data: { outcome: 'delivery_uncertain' },
        error: null,
      })),
      {
        approvalId: 'a-1',
        attemptId: 'att-1',
        orderCtx: ORDER_CTX,
        activeErr: new ReminderTransportFailureError('socket closed', true),
        transportAdmitted: true,
      }
    );
    expect(uncertain.status).toBe(202);
    expect(uncertain.body.outcome).toBe('delivery_uncertain');
  });

  it('returns 200 executed when finalizeReminderAcceptance succeeds and 202 when completion fails', async () => {
    const ok = await finalizeReminderAcceptance(
      makeCtx(async () => ({ data: { outcome: 'executed' }, error: null })),
      {
        approvalId: 'a-1',
        attemptId: 'att-1',
        orderCtx: ORDER_CTX,
        recipientEmail: 'ada@example.com',
        providerMessageId: 'msg-1',
      }
    );
    expect(ok.status).toBe(200);
    expect(ok.body.outcome).toBe('executed');

    const unconfirmed = await finalizeReminderAcceptance(
      makeCtx(async () => ({ data: null, error: { message: 'db lost' } })),
      {
        approvalId: 'a-1',
        attemptId: 'att-1',
        orderCtx: ORDER_CTX,
        recipientEmail: 'ada@example.com',
        providerMessageId: 'msg-1',
      }
    );
    expect(unconfirmed.status).toBe(202);
    expect(unconfirmed.body.outcome).toBe('delivery_uncertain');
  });
});
