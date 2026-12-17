import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockAnonClient = {
  rpc: vi.fn(),
};

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn() },
}));

vi.mock('@/lib/supabase/anon', () => ({
  createAnonClient: vi.fn(() => mockAnonClient),
}));

import { createAnonClient } from '@/lib/supabase/anon';
import { GET } from './route';

function makeTrackedOrder(overrides: Record<string, unknown> = {}) {
  return {
    created_at: '2026-12-16T08:00:00Z',
    currency: 'NGN',
    customer_email: 'jane@example.com',
    customer_name: 'Jane Doe',
    customer_phone: '+2348012345678',
    discount_amount: 0,
    id: 'order-bnpl-1',
    items: [],
    merchant_business_name: 'Test Store',
    merchant_logo_url: null,
    merchant_phone: '+2348000000000',
    merchant_support_email: 'support@test-store.com',
    merchant_support_phone: null,
    order_number: 'ORD-BNPL-1',
    payment_method: 'credit_direct',
    payment_status: 'bnpl_approved',
    shipping_address: { address: '1 Road', city: 'Lagos', state: 'Lagos' },
    shipping_cost: 1000,
    shipping_provider: null,
    shipping_status: 'pending',
    subtotal: 49000,
    total: 50000,
    tracking_number: null,
    updated_at: '2026-12-16T08:05:00Z',
    ...overrides,
  };
}

describe('GET /api/storefront/orders/track-order bnpl_approved support', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(createAnonClient).mockReturnValue(mockAnonClient as never);
  });

  it('includes server-verified inventory_confirmed proof and timeline confirmation for bnpl_approved orders', async () => {
    mockAnonClient.rpc
      .mockResolvedValueOnce({
        data: [makeTrackedOrder({ payment_status: 'bnpl_approved' })],
        error: null,
      })
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: true, error: null });

    const response = await GET(
      new NextRequest(
        'https://example.com/api/storefront/orders/track-order?token=track-bnpl-1&merchant_slug=test-store'
      )
    );
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.order.inventory_confirmed).toBe(true);
    expect(data.order.payment_status).toBe('bnpl_approved');
    expect(
      data.timeline.map((event: { title: string }) => event.title)
    ).toContain('Payment Confirmed');
    expect(mockAnonClient.rpc).toHaveBeenCalledWith(
      'get_order_inventory_proof',
      {
        p_email: null,
        p_order_id: 'order-bnpl-1',
        p_tracking_token: 'track-bnpl-1',
      }
    );
  });

  it('skips inventory proof RPC for bnpl_pending orders', async () => {
    mockAnonClient.rpc
      .mockResolvedValueOnce({
        data: [makeTrackedOrder({ payment_status: 'bnpl_pending' })],
        error: null,
      })
      .mockResolvedValueOnce({ data: null, error: null });

    const response = await GET(
      new NextRequest(
        'https://example.com/api/storefront/orders/track-order?token=track-bnpl-1&merchant_slug=test-store'
      )
    );
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.order.inventory_confirmed).toBe(false);
    expect(mockAnonClient.rpc).not.toHaveBeenCalledWith(
      'get_order_inventory_proof',
      expect.anything()
    );
  });
});
