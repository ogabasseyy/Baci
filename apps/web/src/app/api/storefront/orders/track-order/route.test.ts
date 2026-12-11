import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockAnonClient = {
  rpc: vi.fn(),
};

vi.mock('@/lib/logger', () => ({
  logger: {
    error: vi.fn(),
  },
}));

vi.mock('@/lib/supabase/anon', () => ({
  createAnonClient: vi.fn(() => mockAnonClient),
}));

import { createAnonClient } from '@/lib/supabase/anon';
import { GET } from './route';

function makeTrackedOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: 'order-123',
    order_number: 'ORD-241204-A7K3-2',
    shipping_status: 'pending',
    payment_status: 'paid',
    subtotal: 10000,
    shipping_cost: 1000,
    discount_amount: 0,
    total: 11000,
    currency: 'NGN',
    created_at: '2026-03-23T10:00:00Z',
    updated_at: '2026-03-23T10:00:00Z',
    customer_name: 'Jane Doe',
    customer_email: 'jane@example.com',
    customer_phone: '+2348012345678',
    shipping_address: {
      address: '123 Example Street',
      city: 'Lagos',
      state: 'Lagos',
    },
    tracking_number: null,
    shipping_provider: null,
    merchant_business_name: 'Test Store',
    merchant_logo_url: null,
    merchant_support_email: 'support@test-store.com',
    merchant_support_phone: null,
    merchant_phone: '+2348000000000',
    items: [],
    ...overrides,
  };
}

describe('GET /api/storefront/orders/track-order', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockAnonClient.rpc.mockResolvedValue({ data: null, error: null });
    vi.mocked(createAnonClient).mockReturnValue(mockAnonClient as never);
  });

  it('returns 400 for invalid email lookup input', async () => {
    const request = new NextRequest(
      'https://example.com/api/storefront/orders/track-order?order_number=ORD-001&email=invalid&merchant_slug=test-store'
    );

    const response = await GET(request);
    const data = await response.json();

    expect(response.status).toBe(400);
    expect(data.error).toBe('Invalid input');
    expect(mockAnonClient.rpc).not.toHaveBeenCalled();
  });

  it('tries legacy order-number candidates until a match is found', async () => {
    mockAnonClient.rpc
      .mockResolvedValueOnce({ data: [], error: null })
      .mockResolvedValueOnce({
        data: [makeTrackedOrder({ order_number: '#00001234' })],
        error: null,
      });

    const request = new NextRequest(
      'https://example.com/api/storefront/orders/track-order?order_number=00001234&email=jane@example.com&merchant_slug=test-store'
    );

    const response = await GET(request);
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.order.order_number).toBe('#00001234');
    expect(
      mockAnonClient.rpc.mock.calls.filter(
        ([name]) => name === 'get_order_tracking'
      )
    ).toHaveLength(2);
    expect(mockAnonClient.rpc).toHaveBeenNthCalledWith(
      1,
      'get_order_tracking',
      {
        p_merchant_slug: 'test-store',
        p_order_id: null,
        p_order_number: '00001234',
        p_email: 'jane@example.com',
        p_tracking_token: null,
      }
    );
    expect(mockAnonClient.rpc).toHaveBeenNthCalledWith(
      2,
      'get_order_tracking',
      {
        p_merchant_slug: 'test-store',
        p_order_id: null,
        p_order_number: '#00001234',
        p_email: 'jane@example.com',
        p_tracking_token: null,
      }
    );
  });

  it('uses token lookup without trying order-number fallbacks', async () => {
    mockAnonClient.rpc.mockResolvedValue({
      data: [makeTrackedOrder()],
      error: null,
    });

    const request = new NextRequest(
      'https://example.com/api/storefront/orders/track-order?token=track-token-123&merchant_slug=test-store'
    );

    const response = await GET(request);
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.order.order_number).toBe('ORD-241204-A7K3-2');
    expect(
      mockAnonClient.rpc.mock.calls.filter(
        ([name]) => name === 'get_order_tracking'
      )
    ).toHaveLength(1);
    expect(mockAnonClient.rpc).toHaveBeenCalledWith('get_order_tracking', {
      p_merchant_slug: 'test-store',
      p_order_id: null,
      p_order_number: null,
      p_email: null,
      p_tracking_token: 'track-token-123',
    });
  });

  it('loads the amendment using the same guest proof as the order', async () => {
    mockAnonClient.rpc
      .mockResolvedValueOnce({ data: [makeTrackedOrder()], error: null })
      .mockResolvedValueOnce({
        data: {
          state: 'awaiting_refund',
          holdFulfillment: true,
          balanceDueMinor: 0,
          refundOwedMinor: 5000000,
          documentId: null,
          documentNumber: null,
          order: {
            total: 250000,
            subtotal: 250000,
            amount_paid: 300000,
            payment_status: 'paid',
            shipping_status: 'cancelled',
            updated_at: '2026-11-21T20:00:00Z',
            cancelled_at: '2026-11-21T19:59:00Z',
            paid_at: null,
            shipped_at: null,
            delivered_at: null,
          },
          items: [
            {
              id: 'fixture-line',
              name: 'Replacement',
              quantity: 1,
              price: 250000,
            },
          ],
        },
        error: null,
      });
    const response = await GET(
      new NextRequest(
        'https://example.com/api/storefront/orders/track-order?token=track-token-123&merchant_slug=test-store'
      )
    );
    const data = await response.json();
    expect(response.status).toBe(200);
    expect(data.order.amendment.state).toBe('awaiting_refund');
    expect(data.order.total).toBe(250000);
    expect(data.order.status).toBe('cancelled');
    expect(data.timeline.at(-1)).toMatchObject({
      title: 'Cancelled',
      timestamp: '2026-11-21T19:59:00Z',
    });
    expect(data.items[0].product_name).toBe('Replacement');
    expect(mockAnonClient.rpc).toHaveBeenCalledWith(
      'read_paid_order_amendment_tracking',
      {
        p_order_id: 'order-123',
        p_merchant_slug: 'test-store',
        p_tracking_token: 'track-token-123',
        p_email: null,
      }
    );
  });

  it('exposes tax and gift-wrapping components for settlement attribution', async () => {
    mockAnonClient.rpc.mockResolvedValue({
      data: [makeTrackedOrder({ tax_amount: 750, gift_wrapping_fee: 250 })],
      error: null,
    });

    const request = new NextRequest(
      'https://example.com/api/storefront/orders/track-order?token=track-token-123&merchant_slug=test-store'
    );

    const response = await GET(request);
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.order.tax_amount).toBe(750);
    expect(data.order.gift_wrapping_fee).toBe(250);
  });

  it('forwards the terminal notification-delivery flag for invoice gating', async () => {
    mockAnonClient.rpc.mockResolvedValueOnce({
      data: [makeTrackedOrder({ notification_delivered: true })],
      error: null,
    });
    mockAnonClient.rpc.mockResolvedValueOnce({ data: null, error: null });
    mockAnonClient.rpc.mockResolvedValueOnce({ data: true, error: null });
    mockAnonClient.rpc.mockResolvedValueOnce({
      data: [makeTrackedOrder({})],
      error: null,
    });
    mockAnonClient.rpc.mockResolvedValueOnce({ data: null, error: null });
    mockAnonClient.rpc.mockResolvedValueOnce({ data: true, error: null });

    const request = new NextRequest(
      'https://example.com/api/storefront/orders/track-order?token=track-token-123&merchant_slug=test-store'
    );

    const delivered = await (await GET(request)).json();
    expect(delivered.order.notification_delivered).toBe(true);
    const pending = await (await GET(request)).json();
    // Older RPC projections omit the flag: success screens read that as
    // not delivered and keep their bounded refresh lane.
    expect(pending.order.notification_delivered).toBe(false);
  });

  it('forwards the stored method and raw shipping status for invoice gating', async () => {
    mockAnonClient.rpc.mockResolvedValueOnce({
      data: [makeTrackedOrder({ payment_method: 'invoice' })],
      error: null,
    });
    mockAnonClient.rpc.mockResolvedValueOnce({ data: null, error: null });
    mockAnonClient.rpc.mockResolvedValueOnce({ data: true, error: null });
    mockAnonClient.rpc.mockResolvedValueOnce({
      data: [makeTrackedOrder({})],
      error: null,
    });
    mockAnonClient.rpc.mockResolvedValueOnce({ data: null, error: null });
    mockAnonClient.rpc.mockResolvedValueOnce({ data: true, error: null });

    const request = new NextRequest(
      'https://example.com/api/storefront/orders/track-order?token=track-token-123&merchant_slug=test-store'
    );

    const method = await (await GET(request)).json();
    expect(method.order.payment_method).toBe('invoice');
    expect(method.order.shipping_status).toBe('pending');
    const legacy = await (await GET(request)).json();
    // Older RPC projections omit the method: mobile gates fail closed.
    expect(legacy.order.payment_method).toBeNull();
    expect(legacy.order.shipping_status).toBe('pending');
  });

  it('includes server-verified inventory_confirmed proof for paid orders and skips the RPC for unpaid orders', async () => {
    mockAnonClient.rpc
      .mockResolvedValueOnce({
        data: [makeTrackedOrder({ payment_status: 'paid' })],
        error: null,
      })
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: true, error: null });

    const paidRes = await GET(
      new NextRequest(
        'https://example.com/api/storefront/orders/track-order?token=track-token-123&merchant_slug=test-store'
      )
    );
    expect(paidRes.status).toBe(200);
    expect((await paidRes.json()).order.inventory_confirmed).toBe(true);
    expect(mockAnonClient.rpc).toHaveBeenCalledWith(
      'get_order_inventory_proof',
      {
        p_order_id: 'order-123',
        p_tracking_token: 'track-token-123',
        p_email: null,
      }
    );

    mockAnonClient.rpc.mockClear();
    mockAnonClient.rpc
      .mockResolvedValueOnce({
        data: [makeTrackedOrder({ payment_status: 'unpaid' })],
        error: null,
      })
      .mockResolvedValueOnce({ data: null, error: null });

    const unpaidRes = await GET(
      new NextRequest(
        'https://example.com/api/storefront/orders/track-order?token=track-token-123&merchant_slug=test-store'
      )
    );
    expect(unpaidRes.status).toBe(200);
    expect((await unpaidRes.json()).order.inventory_confirmed).toBe(false);
    expect(mockAnonClient.rpc).not.toHaveBeenCalledWith(
      'get_order_inventory_proof',
      expect.anything()
    );
  });

  it('normalizes a legacy canceled row to cancelled with no delivery estimate', async () => {
    mockAnonClient.rpc.mockResolvedValue({
      data: [makeTrackedOrder({ shipping_status: 'canceled' })],
      error: null,
    });

    const request = new NextRequest(
      'https://example.com/api/storefront/orders/track-order?token=track-token-123&merchant_slug=test-store'
    );

    const response = await GET(request);
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.order.status).toBe('cancelled');
    expect(data.estimated_delivery).toBeNull();
  });

  it('keeps the customer timeline free of processing when the raw status is processing', async () => {
    mockAnonClient.rpc.mockResolvedValue({
      data: [
        makeTrackedOrder({
          shipping_status: 'processing',
          payment_status: 'paid',
        }),
      ],
      error: null,
    });

    const request = new NextRequest(
      'https://example.com/api/storefront/orders/track-order?token=track-token-123&merchant_slug=test-store'
    );

    const response = await GET(request);
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(
      data.timeline.map((event: { title: string }) => event.title)
    ).toEqual(['Order Placed', 'Payment Confirmed', 'On the way']);
    expect(
      data.timeline.some(
        (event: { title: string }) => event.title === 'Processing'
      )
    ).toBe(false);
  });

  it('forwards SSoT can_cancel flag from get_order_tracking', async () => {
    mockAnonClient.rpc.mockResolvedValue({
      data: [makeTrackedOrder({ can_cancel: true })],
      error: null,
    });

    const request = new NextRequest(
      'https://example.com/api/storefront/orders/track-order?token=track-token-123&merchant_slug=test-store'
    );

    const response = await GET(request);
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.order.can_cancel).toBe(true);
  });

  it('reports awaiting_payment instead of placed for unpaid non-POD orders', async () => {
    mockAnonClient.rpc.mockResolvedValue({
      data: [
        makeTrackedOrder({
          shipping_status: 'pending',
          payment_status: 'unpaid',
          payment_method: 'bank_transfer',
        }),
      ],
      error: null,
    });

    const request = new NextRequest(
      'https://example.com/api/storefront/orders/track-order?token=track-token-123&merchant_slug=test-store'
    );

    const response = await GET(request);
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.order.status).toBe('awaiting_payment');
    expect(data.estimated_delivery).toBeNull();
    expect(
      data.timeline.map((event: { title: string }) => event.title)
    ).toEqual(['Order Created', 'Awaiting Payment']);
  });

  it('reports payment_failed instead of placed when payment has failed', async () => {
    mockAnonClient.rpc.mockResolvedValue({
      data: [
        makeTrackedOrder({
          shipping_status: 'pending',
          payment_status: 'failed',
          payment_method: 'credit_direct',
        }),
      ],
      error: null,
    });

    const request = new NextRequest(
      'https://example.com/api/storefront/orders/track-order?token=track-token-123&merchant_slug=test-store'
    );

    const response = await GET(request);
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.order.status).toBe('payment_failed');
    expect(data.estimated_delivery).toBeNull();
    expect(
      data.timeline.map((event: { title: string }) => event.title)
    ).toEqual(['Order Created', 'Payment Failed']);
  });

  it('keeps pay_on_delivery unpaid orders as placed', async () => {
    mockAnonClient.rpc.mockResolvedValue({
      data: [
        makeTrackedOrder({
          shipping_status: 'pending',
          payment_status: 'unpaid',
          payment_method: 'pay_on_delivery',
        }),
      ],
      error: null,
    });

    const request = new NextRequest(
      'https://example.com/api/storefront/orders/track-order?token=track-token-123&merchant_slug=test-store'
    );

    const response = await GET(request);
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.order.status).toBe('placed');
    expect(data.estimated_delivery).not.toBeNull();
    expect(
      data.timeline.map((event: { title: string }) => event.title)
    ).toEqual(['Order Placed']);
  });

  it('reports cancelled with no delivery estimate when payment is refunded', async () => {
    mockAnonClient.rpc.mockResolvedValue({
      data: [
        makeTrackedOrder({
          shipping_status: 'pending',
          payment_status: 'refunded',
          payment_method: 'paystack',
        }),
      ],
      error: null,
    });

    const request = new NextRequest(
      'https://example.com/api/storefront/orders/track-order?token=track-token-123&merchant_slug=test-store'
    );

    const response = await GET(request);
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.order.status).toBe('cancelled');
    expect(data.estimated_delivery).toBeNull();
  });
});
