import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  authenticateApiRequest,
  NextRequest,
  POST,
} from './route.order-test-mocks.test-support';
import {
  baseOrderPayload,
  buildPilotMockSupabase,
  CUSTOMER_ID,
  primeAdminOrderCurrencyRead,
} from './route.redvault-pilot-fixtures.test-support';

const captureServerEventMock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/posthog/server', () => ({
  captureServerEvent: (...args: unknown[]) => captureServerEventMock(...args),
}));

const RPC_DEFAULTS: Record<string, { data: unknown; error: unknown }> = {
  claim_immediate_order_notification_with_proof: {
    data: [{ claim_status: 'processing', claim_token: 't', claimed: true }],
    error: null,
  },
  complete_immediate_order_notification_with_proof: {
    data: null,
    error: null,
  },
  create_storefront_order: {
    data: [
      {
        created_at: '2026-12-16T08:30:00.000Z',
        customer_id: CUSTOMER_ID,
        id: 'order-sync-1',
        order_number: 'ORD-SYNC-1',
        shipping_fee: 0,
        subtotal: 1000,
        total: 1000,
        tracking_token: 'track-sync-1',
      },
    ],
    error: null,
  },
  finalize_wallet_order_payment: { data: null, error: null },
  get_checkout_shipping_quote: { data: null, error: null },
  get_order_variant_overrides: { data: [], error: null },
  has_storefront_order_idempotency_key: { data: false, error: null },
  mark_immediate_order_notification_started_with_proof: {
    data: true,
    error: null,
  },
  persist_storefront_order_delivery_metadata: { data: false, error: null },
  redeem_wallet_for_order: {
    data: [
      {
        new_balance: 0,
        redeemed_amount: 1000,
        success: true,
        transaction_id: '88888888-aaaa-bbbb-cccc-eeeeeeeeeeee',
      },
    ],
    error: null,
  },
};

async function setupOrdersSupabase() {
  const supabase = {
    ...buildPilotMockSupabase({ productRows: [{ id: 'p-1', price: 1000 }] }),
    rpc: vi.fn(
      async (name: string) => RPC_DEFAULTS[name] ?? { data: null, error: null }
    ),
  };
  const supabaseMod = await import('@/lib/supabase/server');
  vi.mocked(supabaseMod.createClient).mockImplementation(
    () => supabase as unknown as never
  );
  return supabase;
}

describe('POST /api/orders server payment_completed', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    captureServerEventMock.mockResolvedValue(true);
    primeAdminOrderCurrencyRead();
    vi.mocked(authenticateApiRequest).mockResolvedValue({
      error: 'Not authenticated',
      supabase: null,
      user: null,
    });
  });

  it('emits payment_completed using ad_tracking distinctId, authUserId fallback, and order:<id> for guests (never customers.id)', async () => {
    const supabase = await setupOrdersSupabase();

    const response = await POST(
      new NextRequest('http://localhost/api/orders', {
        body: JSON.stringify({
          ...baseOrderPayload,
          ad_tracking: { posthog_distinct_id: 'ph-web-sync-1' },
          use_wallet_credit: true,
          wallet_amount: 1000,
        }),
        method: 'POST',
      })
    );

    expect(response.status).toBe(201);
    expect(captureServerEventMock).toHaveBeenCalledWith(
      'payment_completed',
      expect.objectContaining({
        $insert_id: 'payment_completed:order-sync-1',
        order_id: 'order-sync-1',
        payment_intent: 'pay_now',
        payment_method: 'wallet',
        payment_status: 'paid',
        total: 1000,
      }),
      'ph-web-sync-1',
      expect.any(String),
      new Date('2026-12-16T08:30:00.000Z')
    );

    captureServerEventMock.mockClear();
    await POST(
      new NextRequest('http://localhost/api/orders', {
        body: JSON.stringify({
          ...baseOrderPayload,
          use_wallet_credit: true,
          wallet_amount: 1000,
        }),
        method: 'POST',
      })
    );
    expect(captureServerEventMock).toHaveBeenCalledWith(
      'payment_completed',
      expect.any(Object),
      'order:order-sync-1',
      expect.any(String),
      new Date('2026-12-16T08:30:00.000Z')
    );

    captureServerEventMock.mockClear();
    const authUserId = '99999999-1111-4111-8111-111111111111';
    vi.mocked(authenticateApiRequest).mockResolvedValueOnce({
      error: null,
      supabase: supabase as unknown as never,
      user: { id: authUserId } as never,
    });
    await POST(
      new NextRequest('http://localhost/api/orders', {
        body: JSON.stringify({
          ...baseOrderPayload,
          use_wallet_credit: true,
          wallet_amount: 1000,
        }),
        method: 'POST',
      })
    );
    expect(captureServerEventMock).toHaveBeenCalledWith(
      'payment_completed',
      expect.any(Object),
      authUserId,
      expect.any(String),
      new Date('2026-12-16T08:30:00.000Z')
    );
  });

  it('does not emit for proforma invoice, pay-on-delivery, or unpaid gateway order creation', async () => {
    await setupOrdersSupabase();

    for (const payment_method of ['invoice', 'pod', 'paystack']) {
      await POST(
        new NextRequest('http://localhost/api/orders', {
          body: JSON.stringify({ ...baseOrderPayload, payment_method }),
          method: 'POST',
        })
      );
    }

    expect(captureServerEventMock).not.toHaveBeenCalledWith(
      'payment_completed',
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything()
    );
  });
});
