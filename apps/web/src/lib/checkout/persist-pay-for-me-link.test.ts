import { describe, expect, it, vi } from 'vitest';
import { persistPayForMeLink } from './persist-pay-for-me-link';

describe('persistPayForMeLink', () => {
  it('skips non-payforme orders without calling RPC', async () => {
    const rpc = vi.fn();
    const result = await persistPayForMeLink({
      supabase: { rpc } as never,
      orderId: 'order-1',
      merchantId: 'merchant-1',
      trackingToken: 'trk_123',
      effectivePaymentMethod: 'paystack',
    });
    expect(result).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('persists and returns the generated Pay for Me link', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [
        {
          token: 'pfm_0123456789abcdef0123456789abcdef',
          expires_at: '2026-12-13T20:00:00.000Z',
          requester_display_name: 'Bassey O.',
          payer_name: 'Tunde',
          note: 'Birthday gift',
        },
      ],
      error: null,
    });

    const result = await persistPayForMeLink({
      supabase: { rpc } as never,
      orderId: 'order-1',
      merchantId: 'merchant-1',
      trackingToken: 'trk_123',
      effectivePaymentMethod: 'payforme',
      details: {
        payer_name: 'Tunde',
        payer_email: 'tunde@example.com',
        note: 'Birthday gift',
      },
    });

    expect(rpc).toHaveBeenCalledWith('create_storefront_pay_for_me_link', {
      p_order_id: 'order-1',
      p_merchant_id: 'merchant-1',
      p_tracking_token: 'trk_123',
      p_payer_name: 'Tunde',
      p_payer_email: 'tunde@example.com',
      p_note: 'Birthday gift',
    });
    expect(result).toEqual({
      token: 'pfm_0123456789abcdef0123456789abcdef',
      expiresAt: '2026-12-13T20:00:00.000Z',
      requesterDisplayName: 'Bassey O.',
      payerName: 'Tunde',
      note: 'Birthday gift',
    });
  });

  it('returns null gracefully when RPC fails', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: null,
      error: { message: 'db error' },
    });
    const result = await persistPayForMeLink({
      supabase: { rpc } as never,
      orderId: 'order-1',
      merchantId: 'merchant-1',
      trackingToken: 'trk_123',
      effectivePaymentMethod: 'payforme',
    });
    expect(result).toBeNull();
  });
});
