import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/slug-alias-cache', () => ({
  getCurrentSlugForAlias: vi.fn().mockResolvedValue(null),
}));

import { loadStorefrontPayForMeRequest } from './pay-for-me-request';

const VALID_TOKEN = 'pfm_0123456789abcdef0123456789abcdef';

describe('loadStorefrontPayForMeRequest', () => {
  it('returns null without hitting RPC for invalid tokens', async () => {
    const rpc = vi.fn();
    expect(
      await loadStorefrontPayForMeRequest({
        supabase: { rpc } as never,
        merchantSlug: 'ogabassey',
        token: 'bad',
      })
    ).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('maps PII-safe Pay for Me projection and capabilities cleanly', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [
        {
          order_id: 'ord-1',
          order_number: 'ORD-1001',
          merchant_id: 'mer-1',
          merchant_slug: 'ogabassey',
          merchant_business_name: 'Ogabassey',
          merchant_logo_url: 'https://cdn.example.com/logo.png',
          merchant_country: 'NG',
          merchant_support_email: 'help@ogabassey.com',
          merchant_support_phone: '+2348000000000',
          requester_display_name: 'Bassey O.',
          payer_name: 'Tunde',
          note: 'Birthday gift',
          currency: 'NGN',
          subtotal: 150000,
          shipping_fee: 5000,
          tax_amount: 0,
          discount_amount: 0,
          gift_wrapping_fee: 0,
          total: 155000,
          amount_paid: 0,
          outstanding_balance: 155000,
          retained_shipping_kobo: 0,
          payment_status: 'unpaid',
          shipping_status: 'pending',
          payment_method: 'payforme',
          expires_at: '2026-12-13T20:00:00.000Z',
          is_expired: false,
          is_paid: false,
          is_cancelled: false,
          has_gateway_attempt: false,
          has_local_credit: false,
          oxygen_claimed: false,
          oxygen_claimed_by_me: false,
          paystack_enabled: true,
          paystack_subaccount_configured: true,
          korapay_enabled: false,
          wallet_paystack_dva_enabled: true,
          juicyway_enabled: true,
          credit_direct_enabled: true,
          credit_direct_min_amount: 10000,
          credit_direct_max_amount: 5000000,
          oxygen_enabled: true,
          oxygen_available: true,
          items: [
            {
              id: 'item-1',
              name: 'iPhone 16',
              variant_name: '128GB Black',
              condition: 'new',
              quantity: 1,
              price: 150000,
              image_url: 'https://cdn.example.com/iphone.jpg',
            },
          ],
          virtual_account: null,
        },
      ],
      error: null,
    });

    const result = await loadStorefrontPayForMeRequest({
      supabase: { rpc } as never,
      merchantSlug: 'ogabassey',
      token: VALID_TOKEN,
    });

    expect(result).not.toBeNull();
    expect(result?.requester_display_name).toBe('Bassey O.');
    expect(result?.outstanding_balance).toBe(155000);
    expect(result?.capabilities.credit_direct_enabled).toBe(true);
    expect(result?.capabilities.oxygen_available).toBe(true);
    expect(result?.items).toHaveLength(1);
    expect(result).not.toHaveProperty('customer_email');
    expect(result).not.toHaveProperty('tracking_token');
  });
});
