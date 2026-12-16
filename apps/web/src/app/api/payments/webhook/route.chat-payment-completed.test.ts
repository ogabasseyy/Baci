import { createHmac } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  captureServerEvent: vi.fn(),
  serviceClient: {
    from: vi.fn(),
    rpc: vi.fn(),
  },
}));

vi.mock('@/lib/posthog/server', () => ({
  captureServerEvent: (...args: unknown[]) => mocks.captureServerEvent(...args),
}));

vi.mock('@/env', async () => {
  const actual = await vi.importActual('@/env');
  return {
    ...(actual as Record<string, unknown>),
    env: {
      KORAPAY_SECRET_KEY: 'test-korapay-secret',
      NEXT_PUBLIC_ROOT_DOMAIN: 'usebaci.com',
      PAYSTACK_SECRET_KEY: 'test-paystack-secret',
    },
  };
});

vi.mock('next/headers', () => ({
  cookies: vi.fn(() => ({ get: vi.fn(), set: vi.fn() })),
}));

vi.mock('next/server', async () => {
  const actual = await vi.importActual('next/server');
  return {
    ...actual,
    after: vi.fn((cb: () => Promise<void>) => {
      void cb().catch(() => undefined);
    }),
  };
});

vi.mock('@/lib/go54', () => ({
  isGo54Configured: vi.fn(() => true),
  registerDomain: vi.fn(),
}));

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

vi.mock('@/lib/korapay', () => ({
  verifyPayment: vi.fn().mockResolvedValue({
    data: {
      amount: 11000,
      currency: 'NGN',
      paid_at: '2026-12-16T08:40:00.000Z',
      reference: 'CHAT-REF-1',
      status: 'success',
    },
    success: true,
  }),
}));

vi.mock('@/lib/paystack', () => ({
  calculatePlatformFee: vi.fn(() => ({ platformFee: 0 })),
  verifyTransaction: vi.fn(),
}));

vi.mock('@/lib/expo-push', () => ({
  notifyNewOrder: vi.fn().mockResolvedValue(undefined),
  notifyPaymentReceived: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/lib/zeptomail', () => ({
  sendEmail: vi.fn().mockResolvedValue({ success: true }),
}));

vi.mock('@/lib/payments/record-chat-order-settlement', () => ({
  recordChatOrderSettlement: vi.fn().mockResolvedValue(true),
}));

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: vi.fn(() => mocks.serviceClient),
}));

import { POST } from './route';

function makeKorapayRequest(body: Record<string, unknown>) {
  const bodyString = JSON.stringify(body);
  const korapaySecret = process.env.KORAPAY_SECRET_KEY ?? '';
  const sig = createHmac('sha256', korapaySecret)
    .update(JSON.stringify(body.data ?? body))
    .digest('hex');
  return {
    headers: new Headers({ 'x-korapay-signature': sig }),
    json: vi.fn(async () => body),
    text: vi.fn(async () => bodyString),
    url: 'https://usebaci.com/api/payments/webhook',
  } as unknown as NextRequest;
}

describe('POST /api/payments/webhook CHAT- order payment_completed', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('KORAPAY_SECRET_KEY', 'test-korapay-secret');
    vi.stubEnv('PAYSTACK_SECRET_KEY', 'test-paystack-secret');
    mocks.captureServerEvent.mockResolvedValue(true);
    mocks.serviceClient.from.mockImplementation((table: string) => {
      if (table === 'chat_orders') {
        return {
          eq: vi.fn().mockReturnThis(),
          select: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: {
              created_at: '2026-12-16T08:35:00.000Z',
              customer_email: 'jane@example.com',
              customer_id: 'cust-chat-1',
              customer_name: 'Jane Doe',
              customer_phone: null,
              id: 'chat-order-1',
              items: [
                { name: 'Item', price: 10000, product_id: 'p1', quantity: 2 },
              ],
              merchant_id: 'merchant-1',
              session_id: 'sess-1',
              shipping_address: null,
              shipping_fee: 1000,
              status: 'pending_payment',
              subtotal: 10000,
            },
            error: null,
          }),
        };
      }
      return {
        eq: vi.fn().mockReturnThis(),
        select: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({ data: null, error: null }),
      };
    });
  });

  it('emits payment_completed when convert_chat_order_to_paid_order_with_inventory creates a fresh paid order', async () => {
    mocks.serviceClient.rpc.mockResolvedValue({
      data: {
        already_processed: false,
        order_id: 'order-chat-1',
        order_number: 'ORD-CHAT-1',
        success: true,
      },
      error: null,
    });

    const response = await POST(
      makeKorapayRequest({
        data: {
          amount: 11000,
          reference: 'CHAT-REF-1',
          status: 'success',
        },
        event: 'charge.success',
      })
    );

    expect(response.status).toBe(200);
    expect(mocks.captureServerEvent).toHaveBeenCalledExactlyOnceWith(
      'payment_completed',
      expect.objectContaining({
        $insert_id: 'payment_completed:order-chat-1',
        channel: 'web',
        item_count: 2,
        merchant_id: 'merchant-1',
        order_id: 'order-chat-1',
        order_number: 'ORD-CHAT-1',
        payment_intent: 'pay_now',
        payment_method: 'korapay',
        payment_status: 'paid',
        reference: 'CHAT-REF-1',
        source: 'web_checkout',
        total: 11000,
      }),
      'order:order-chat-1',
      expect.any(String),
      new Date('2026-12-16T08:40:00.000Z')
    );
  });

  it('does not emit on already_processed chat order replay', async () => {
    mocks.serviceClient.rpc.mockResolvedValue({
      data: {
        already_processed: true,
        order_id: 'order-chat-1',
        order_number: 'ORD-CHAT-1',
        success: true,
      },
      error: null,
    });

    const response = await POST(
      makeKorapayRequest({
        data: {
          amount: 11000,
          reference: 'CHAT-REF-1',
          status: 'success',
        },
        event: 'charge.success',
      })
    );

    expect(response.status).toBe(200);
    expect(mocks.captureServerEvent).not.toHaveBeenCalled();
  });

  it('falls back to chatOrder.created_at when gatewayResponse.paid_at is omitted', async () => {
    const { verifyPayment } = await import('@/lib/korapay');
    vi.mocked(verifyPayment).mockResolvedValueOnce({
      data: {
        amount: 11000,
        currency: 'NGN',
        reference: 'CHAT-REF-1',
        status: 'success',
      },
      success: true,
    } as never);
    mocks.serviceClient.rpc.mockResolvedValue({
      data: {
        already_processed: false,
        order_id: 'order-chat-2',
        order_number: 'ORD-CHAT-2',
        success: true,
      },
      error: null,
    });

    const response = await POST(
      makeKorapayRequest({
        data: {
          amount: 11000,
          reference: 'CHAT-REF-1',
          status: 'success',
        },
        event: 'charge.success',
      })
    );

    expect(response.status).toBe(200);
    expect(mocks.captureServerEvent).toHaveBeenCalledWith(
      'payment_completed',
      expect.objectContaining({ order_id: 'order-chat-2' }),
      'order:order-chat-2',
      expect.any(String),
      new Date('2026-12-16T08:35:00.000Z')
    );
  });
});
