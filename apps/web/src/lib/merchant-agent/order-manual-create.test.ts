import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MerchantAgentAuthContext } from './auth-context';
import {
  buildManualOrderDraft,
  createMerchantAgentManualOrder,
} from './order-manual-create';

function makeCtx(
  rpcImpl: () => Promise<{ data: unknown; error: unknown }>,
  canCreate = true
): MerchantAgentAuthContext {
  return {
    supabase: {
      rpc: vi.fn(rpcImpl),
    } as unknown as MerchantAgentAuthContext['supabase'],
    userId: '11111111-1111-4111-8111-111111111111',
    merchantId: '22222222-2222-4222-8222-222222222222',
    merchantSlug: 'pilot',
    businessName: 'Pilot',
    access: {
      merchantId: '22222222-2222-4222-8222-222222222222',
      role: canCreate ? 'owner' : 'viewer',
      isOwner: canCreate,
      isStaff: !canCreate,
      permissions: canCreate ? { full_access: { all: true } } : {},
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

const REQUEST = {
  idempotencyKey: '33333333-3333-4333-8333-333333333333',
  customerName: 'Ada Okafor',
  currency: 'NGN',
  paymentStatus: 'unpaid' as const,
  discountAmount: 0,
  shippingFee: 0,
  taxAmount: 0,
  items: [{ name: 'USB-C Hub', quantity: 1, price: 15000 }],
};

describe('order-manual-create', () => {
  beforeEach(() => {
    vi.stubEnv(
      'MERCHANT_AGENT_RPC_SECRET',
      'merchant_agent_test_secret_0123456789abcdef0123456789abcdef'
    );
  });

  it('fills default merchant currency and contract version in buildManualOrderDraft', () => {
    const draft = buildManualOrderDraft(
      makeCtx(async () => ({ data: null, error: null })),
      {
        customerName: 'Ada',
        currency: '',
        paymentStatus: 'unpaid',
        discountAmount: 0,
        shippingFee: 0,
        taxAmount: 0,
        items: [{ name: 'Item', quantity: 1, price: 1000 }],
      }
    );
    expect(draft.currency).toBe('NGN');
    expect(draft.contractVersion).toBeTruthy();
  });

  it('returns 403 when caller lacks orders:create permission and 503 on ambiguous RPC errors', async () => {
    const forbidden = await createMerchantAgentManualOrder(
      makeCtx(async () => ({ data: null, error: null }), false),
      REQUEST
    );
    expect(forbidden).toMatchObject({ ok: false, status: 403 });

    const transient = await createMerchantAgentManualOrder(
      makeCtx(async () => ({
        data: null,
        error: { code: '57014', message: 'statement timeout' },
      })),
      REQUEST
    );
    expect(transient).toMatchObject({ ok: false, status: 503 });
  });

  it('returns 409 on idempotency conflict and 200 payload on created outcome', async () => {
    const conflict = await createMerchantAgentManualOrder(
      makeCtx(async () => ({
        data: { outcome: 'conflict', error_code: 'IDEMPOTENCY_KEY_CONFLICT' },
        error: null,
      })),
      REQUEST
    );
    expect(conflict).toMatchObject({ ok: false, status: 409 });

    const created = await createMerchantAgentManualOrder(
      makeCtx(async () => ({
        data: {
          outcome: 'created',
          response: {
            orderId: '44444444-4444-4444-8444-444444444444',
            orderNumber: 'ORD-55',
            total: 15000,
            amountPaid: 0,
            paymentStatus: 'unpaid',
            shippingStatus: 'pending',
          },
        },
        error: null,
      })),
      REQUEST
    );
    expect(created).toEqual({
      ok: true,
      data: {
        outcome: 'created',
        orderId: '44444444-4444-4444-8444-444444444444',
        orderNumber: 'ORD-55',
        total: 15000,
        amountPaid: 0,
        paymentStatus: 'unpaid',
        shippingStatus: 'pending',
      },
    });
  });
});
