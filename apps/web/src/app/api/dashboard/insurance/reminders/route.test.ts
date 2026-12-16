import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';

const mockAuth = vi.fn();
const mockCsrf = vi.fn();
const mockGetMerchant = vi.fn();
const mockHasPermission = vi.fn();
const mockResolveContext = vi.fn();
const mockSendActivation = vi.fn();
const mockSendInspection = vi.fn();
const mockSendExpiry = vi.fn();

vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: (...args: unknown[]) => mockAuth(...args),
}));

vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: (...args: unknown[]) => mockCsrf(...args),
}));

vi.mock('@/lib/get-merchant-for-api-request', () => ({
  getMerchantForApiRequest: (...args: unknown[]) => mockGetMerchant(...args),
  toUserAccess: vi.fn((ctx: unknown) => ctx),
}));

vi.mock('@/lib/api-permissions', () => ({
  hasPermission: (...args: unknown[]) => mockHasPermission(...args),
}));

vi.mock('@/services/assurance-lifecycle-notifications', () => ({
  resolveMerchantAssuranceContext: (...args: unknown[]) =>
    mockResolveContext(...args),
  sendActivationReminder: (...args: unknown[]) => mockSendActivation(...args),
  sendInspectionStatusNotification: (...args: unknown[]) =>
    mockSendInspection(...args),
  sendTargetedExpiryReminder: (...args: unknown[]) => mockSendExpiry(...args),
}));

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

describe('POST /api/dashboard/insurance/reminders', () => {
  const orderId = '11111111-1111-4111-8111-111111111111';
  const itemId = '22222222-2222-4222-8222-222222222222';
  const policyId = '33333333-3333-4333-8333-333333333333';

  beforeEach(() => {
    vi.clearAllMocks();
    mockCsrf.mockResolvedValue({ valid: true });
    mockGetMerchant.mockResolvedValue({ merchantId: 'merch-1' });
    mockHasPermission.mockReturnValue(true);
    mockResolveContext.mockResolvedValue({
      merchantId: 'merch-1',
      merchantName: 'Ogabassey',
      assuranceUrl: 'https://ogabassey.com/account/assurance',
    });
    mockSendActivation.mockResolvedValue({
      sent: true,
      duplicate: false,
      channel: 'email',
      eventType: 'activation_reminder_manual',
    });
    mockSendInspection.mockResolvedValue({
      sent: true,
      duplicate: false,
      channel: 'email_and_push',
      eventType: 'inspection_reminder_manual',
    });

    mockAuth.mockResolvedValue({
      user: { id: 'user-1' },
      supabase: {
        from: vi.fn((table: string) => {
          const chain = {
            select: () => chain,
            eq: () => chain,
            maybeSingle: () =>
              Promise.resolve(
                table === 'order_items'
                  ? {
                      data: {
                        id: itemId,
                        name: 'iPhone 16',
                        order_id: orderId,
                        orders: {
                          id: orderId,
                          order_number: 'ORD-9',
                          customer_id: 'cust-1',
                          customer_name: 'Ada',
                          customer_email: 'ada@example.com',
                        },
                      },
                      error: null,
                    }
                  : {
                      data: {
                        id: policyId,
                        order_id: orderId,
                        customer_id: 'cust-1',
                        customer_email: 'ada@example.com',
                        customer_name: 'Ada',
                        mycover_policy_number: 'MCA-9',
                        inspection_status: 'pending',
                        inspection_link: 'https://inspect.mycover.ai/9',
                        policy_expiry_date: '2027-01-10T00:00:00Z',
                        items_insured: { product_name: 'iPhone 16' },
                      },
                      error: null,
                    }
              ),
          };
          return chain;
        }),
      },
    });
  });

  it('rejects invalid UUID payloads with 400', async () => {
    const req = new NextRequest(
      'https://usebaci.com/api/dashboard/insurance/reminders',
      {
        method: 'POST',
        body: JSON.stringify({ kind: 'inspection', policyId: 'not-a-uuid' }),
      }
    );
    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it('dispatches a manual activation reminder when authorized', async () => {
    const req = new NextRequest(
      'https://usebaci.com/api/dashboard/insurance/reminders',
      {
        method: 'POST',
        body: JSON.stringify({
          kind: 'activation',
          orderId,
          orderItemId: itemId,
        }),
      }
    );
    const res = await POST(req);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(mockSendActivation).toHaveBeenCalledWith(
      expect.objectContaining({ cadence: 'manual', orderItemId: itemId })
    );
  });

  it('dispatches a manual inspection reminder for pending inspection', async () => {
    const req = new NextRequest(
      'https://usebaci.com/api/dashboard/insurance/reminders',
      {
        method: 'POST',
        body: JSON.stringify({ kind: 'inspection', policyId }),
      }
    );
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(mockSendInspection).toHaveBeenCalledWith(
      expect.objectContaining({ cadenceKey: 'manual', policyId })
    );
  });
});
