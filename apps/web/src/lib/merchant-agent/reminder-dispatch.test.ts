import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MerchantAgentAuthContext } from './auth-context';

const { loadContextMock, sendEmailMock } = vi.hoisted(() => ({
  loadContextMock: vi.fn(),
  sendEmailMock: vi.fn(),
}));

vi.mock('./reminder-payload', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return { ...actual, loadReminderOrderContext: loadContextMock };
});

vi.mock('./reminder-email-sender', () => ({
  sendMerchantAgentReminderEmail: sendEmailMock,
}));

import { executeReminderApprovalDispatch } from './reminder-dispatch';

function makeCtx(
  rpcImpl: () => Promise<{ data: unknown; error: unknown }>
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

describe('executeReminderApprovalDispatch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv(
      'MERCHANT_AGENT_RPC_SECRET',
      'merchant_agent_test_secret_0123456789abcdef0123456789abcdef'
    );
  });

  it('returns 404 when the order context is missing and 409 on in_progress claims', async () => {
    loadContextMock.mockResolvedValueOnce(null);
    const missing = await executeReminderApprovalDispatch(
      makeCtx(async () => ({ data: {}, error: null })),
      { approvalId: 'a-1', orderId: 'o-1', idempotencyKey: 'k-1' }
    );
    expect(missing.status).toBe(404);

    loadContextMock.mockResolvedValueOnce({
      orderId: 'o-1',
      orderNumber: 'ORD-1',
      customerId: 'c-1',
      customerName: 'Ada',
      customerEmail: 'ada@example.com',
      customerPhone: null,
      items: [],
      total: 5000,
      amountPaid: 0,
      balanceDue: 5000,
      currency: 'NGN',
      paymentLink: 'https://pilot.usebaci.com/pay/ORD-1',
      whatsappShareUrl: 'https://wa.me/2348012345678',
      merchantUrl: 'https://pilot.usebaci.com',
      dvaSummary: null,
    });
    const inProgress = await executeReminderApprovalDispatch(
      makeCtx(async () => ({ data: { outcome: 'in_progress' }, error: null })),
      { approvalId: 'a-1', orderId: 'o-1', idempotencyKey: 'k-1' }
    );
    expect(inProgress.status).toBe(409);
    expect(inProgress.body.outcome).toBe('in_progress');
    expect(sendEmailMock).not.toHaveBeenCalled();
  });
});
