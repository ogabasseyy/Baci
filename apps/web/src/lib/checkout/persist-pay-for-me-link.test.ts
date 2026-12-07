import { describe, expect, it, vi } from 'vitest';
import {
  PayForMeLinkPersistenceError,
  persistPayForMeLink,
} from './persist-pay-for-me-link';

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

  it('retries once and throws PayForMeLinkPersistenceError when RPC fails', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: null,
      error: { message: 'db error' },
    });
    await expect(
      persistPayForMeLink({
        supabase: { rpc } as never,
        orderId: 'order-1',
        merchantId: 'merchant-1',
        trackingToken: 'trk_123',
        effectivePaymentMethod: 'payforme',
      })
    ).rejects.toBeInstanceOf(PayForMeLinkPersistenceError);
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('recovers when the second attempt succeeds', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: null, error: { message: 'transient' } })
      .mockResolvedValueOnce({
        data: [
          {
            token: 'pfm_abcdef0123456789abcdef0123456789',
            expires_at: '2026-12-13T20:00:00.000Z',
            requester_display_name: 'Ada O.',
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
    });
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(result?.token).toBe('pfm_abcdef0123456789abcdef0123456789');
  });

  it('fails fast with PAYMENT_RAIL_LOCKED without retrying when a replayed order already started another payment rail', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: null,
      error: { message: 'order_payment_rail_locked' },
    });
    await expect(
      persistPayForMeLink({
        supabase: { rpc } as never,
        orderId: 'order-1',
        merchantId: 'merchant-1',
        trackingToken: 'trk_123',
        effectivePaymentMethod: 'payforme',
      })
    ).rejects.toMatchObject({
      name: 'PayForMeLinkPersistenceError',
      code: 'PAYMENT_RAIL_LOCKED',
    });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('rejects reverse method-change replays that leave an existing Pay for Me order active', async () => {
    const rpc = vi.fn();
    await expect(
      persistPayForMeLink({
        supabase: { rpc } as never,
        orderId: 'order-1',
        merchantId: 'merchant-1',
        trackingToken: 'trk_123',
        effectivePaymentMethod: 'paystack',
        storedPaymentMethod: 'payforme',
      })
    ).rejects.toMatchObject({
      name: 'PayForMeLinkPersistenceError',
      code: 'PAYMENT_RAIL_LOCKED',
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('fails fast with NO_AVAILABLE_RAIL when no downstream payer rail is configured', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: null,
      error: { message: 'pay_for_me_no_available_rail' },
    });
    await expect(
      persistPayForMeLink({
        supabase: { rpc } as never,
        orderId: 'order-1',
        merchantId: 'merchant-1',
        trackingToken: 'trk_123',
        effectivePaymentMethod: 'payforme',
      })
    ).rejects.toMatchObject({
      name: 'PayForMeLinkPersistenceError',
      code: 'NO_AVAILABLE_RAIL',
    });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('uses PAY_FOR_ME_LINK_EXPIRY_DAYS (72h / 3 days) when RPC omits expires_at', async () => {
    const fixedNow = Date.parse('2026-12-07T08:00:00.000Z');
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(fixedNow);
    try {
      const rpc = vi.fn().mockResolvedValue({
        data: [
          {
            token: 'pfm_0123456789abcdef0123456789abcdef',
            requester_display_name: 'Bassey O.',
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
      });

      expect(result?.expiresAt).toBe('2026-12-10T08:00:00.000Z');
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('fails closed with LINK_UNAVAILABLE when trackingToken is missing for a payforme order', async () => {
    const rpc = vi.fn();
    await expect(
      persistPayForMeLink({
        supabase: { rpc } as never,
        orderId: 'order-1',
        merchantId: 'merchant-1',
        trackingToken: '   ',
        effectivePaymentMethod: 'payforme',
      })
    ).rejects.toMatchObject({
      name: 'PayForMeLinkPersistenceError',
      code: 'LINK_UNAVAILABLE',
    });
    expect(rpc).not.toHaveBeenCalled();
  });
});
