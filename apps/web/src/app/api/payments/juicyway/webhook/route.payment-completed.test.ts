import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as webhookTest from './route.test-helpers';

const captureServerEventMock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/posthog/server', () => ({
  captureServerEvent: (...args: unknown[]) => captureServerEventMock(...args),
}));

let mockVerifyWebhookSignature: ReturnType<typeof vi.fn>;

describe('POST /api/payments/juicyway/webhook payment_completed', () => {
  beforeEach(async () => {
    captureServerEventMock.mockReset().mockResolvedValue(true);
    mockVerifyWebhookSignature = await webhookTest.setupJuicywayWebhookTest();
    mockVerifyWebhookSignature.mockResolvedValue(true);
  });

  function setupJuicywaySupabase(
    options: { alreadyPaid?: boolean; cancelled?: boolean } = {}
  ) {
    const orderRow = {
      ad_tracking: { posthog_distinct_id: 'ph-jw-anon-1' },
      cancelled_at: null,
      created_at: '2026-12-16T08:00:00.000Z',
      currency: 'NGN',
      customer_email: 'buyer@example.com',
      customer_id: 'cust-jw-1',
      customer_name: 'Buyer',
      customer_phone: null,
      external_source: null,
      id: 'order-jw-1',
      import_job_id: null,
      merchant_id: 'merchant-123',
      order_items: [
        {
          condition: null,
          id: 'item-1',
          name: 'Phone',
          price: 100000,
          product_id: 'p1',
          quantity: 2,
          variant_name: null,
        },
      ],
      order_number: 'ORD-JW-1',
      payment_method: 'juicyway',
      payment_status: options.cancelled ? 'cancelled' : 'paid',
      recorded_by_user_id: null,
      shipping_address: null,
      shipping_fee: '0',
      shipping_status: options.cancelled ? 'cancelled' : 'processing',
      source: 'online_store',
      subtotal: '100000',
      total: '100000',
      updated_at: '2026-12-16T08:20:00.000Z',
    };

    const txSelect = {
      eq: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({
        data: {
          amount: 100000,
          created_at: '2026-12-16T08:00:00.000Z',
          id: 'tx-jw-1',
          merchant_id: 'merchant-123',
          metadata: {
            juicyway_expected_amount: 10000,
            juicyway_expected_currency: 'NGN',
          },
          order_id: 'order-jw-1',
          platform_fee: 1000,
          status: 'pending',
        },
        error: null,
      }),
    };
    const txUpdate = { eq: vi.fn().mockResolvedValue({ error: null }) };

    const ordersUpdateChain = {
      eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: options.alreadyPaid ? null : orderRow,
        error: null,
      }),
      select: vi.fn().mockReturnThis(),
    };
    const terminalOrdersChain = {
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: {
          cancelled_at: null,
          id: 'order-jw-1',
          order_number: 'ORD-JW-1',
          payment_status: 'paid',
          shipping_status: 'processing',
        },
        error: null,
      }),
      single: vi.fn().mockResolvedValue({
        data: orderRow,
        error: null,
      }),
    };

    webhookTest.mockAdminSupabase.from.mockImplementation((table?: string) => {
      if (table === 'transactions') {
        return {
          select: vi.fn(() => txSelect),
          update: vi.fn(() => txUpdate),
        } as never;
      }
      if (table === 'orders') {
        return webhookTest.wrapOrdersTableMock({
          select: vi.fn(() => terminalOrdersChain),
          update: vi.fn(() => ordersUpdateChain),
        }) as never;
      }
      if (table === 'merchants') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              single: vi.fn().mockResolvedValue({ data: null, error: null }),
            })),
          })),
        } as never;
      }
      return webhookTest.mockSupabase.from(table) as never;
    });
    webhookTest.mockAdminSupabase.rpc.mockResolvedValue({
      data: { current_status: 'claimed', we_won: true },
      error: null,
    });
  }

  it('emits canonical payment_completed on verified Juicyway paid transition', async () => {
    setupJuicywaySupabase();
    const basePayload = webhookTest.createSuccessPayload();
    const payload = {
      ...basePayload,
      data: {
        ...basePayload.data,
        amount: 10000,
        currency: 'NGN',
        date: '2026-12-16T08:20:00.000Z',
      },
    };

    const res = await webhookTest.postJuicywayWebhook(
      webhookTest.createWebhookRequest(payload)
    );

    expect(res.status).toBe(200);
    expect(captureServerEventMock).toHaveBeenCalledExactlyOnceWith(
      'payment_completed',
      expect.objectContaining({
        $insert_id: 'payment_completed:order-jw-1',
        item_count: 2,
        order_id: 'order-jw-1',
        payment_intent: 'pay_now',
        payment_method: 'juicyway',
        payment_status: 'paid',
        reference: payload.data.reference,
        total: 100000,
      }),
      'ph-jw-anon-1',
      expect.any(String),
      new Date('2026-12-16T08:20:00.000Z')
    );
  });

  it('does not emit when 0-row flip finds already-paid order or clamped cancelled order', async () => {
    const basePayload = webhookTest.createSuccessPayload();
    const payload = {
      ...basePayload,
      data: { ...basePayload.data, amount: 10000, currency: 'NGN' },
    };
    setupJuicywaySupabase({ alreadyPaid: true });
    await webhookTest.postJuicywayWebhook(
      webhookTest.createWebhookRequest(payload)
    );
    expect(captureServerEventMock).not.toHaveBeenCalled();

    setupJuicywaySupabase({ cancelled: true });
    await webhookTest.postJuicywayWebhook(
      webhookTest.createWebhookRequest(payload)
    );
    expect(captureServerEventMock).not.toHaveBeenCalled();
  });
});
