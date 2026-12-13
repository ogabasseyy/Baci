import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getStorefrontFeatures: vi.fn(),
  createAnonClient: vi.fn(),
  checkRateLimit: vi.fn(),
}));

vi.mock('@/lib/storefront/get-storefront-features', () => ({
  getStorefrontFeatures: mocks.getStorefrontFeatures,
}));
vi.mock('@/lib/supabase/anon', () => ({
  createAnonClient: mocks.createAnonClient,
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: mocks.checkRateLimit,
}));

import { POST } from './route';

const MERCHANT_ID = '00000000-0000-4000-8000-000000000001';
const TECNO_ID = '00000000-0000-4000-8000-000000000010';
const IPHONE_ID = '00000000-0000-4000-8000-000000000011';

describe('POST /api/storefront/pay-on-delivery/eligibility', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getStorefrontFeatures.mockResolvedValue({
      status: 200,
      merchantId: MERCHANT_ID,
      features: {},
      degraded: false,
    });
  });

  it('does not charge the same network counter again after middleware', async () => {
    const result = await POST(
      new NextRequest(
        'https://usebaci.com/api/storefront/pay-on-delivery/eligibility',
        { method: 'POST', body: '{}' }
      )
    );
    expect(result.status).toBe(400);
    expect(mocks.checkRateLimit).not.toHaveBeenCalled();
  });

  it('returns per-item eligibility and podGroupSummary for a mixed cart', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: {
        eligible: false,
        reasonCode: 'POD_CART_ITEM_INELIGIBLE',
        ineligibleProductIds: [IPHONE_ID],
        itemEligibility: {
          [TECNO_ID]: true,
          [IPHONE_ID]: false,
        },
        podGroupSummary: {
          eligible: true,
          reasonCode: null,
          subtotal: '320000.00',
          minimumProductSubtotal: null,
          maximumProductSubtotal: '1000000.00',
          currency: 'NGN',
        },
      },
      error: null,
    });
    mocks.createAnonClient.mockReturnValue({ rpc });

    const res = await POST(
      new NextRequest(
        'http://localhost/api/storefront/pay-on-delivery/eligibility',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            merchantSlug: 'ogabassey',
            currency: 'NGN',
            items: [
              { productId: TECNO_ID, quantity: 1 },
              { productId: IPHONE_ID, quantity: 1 },
            ],
          }),
        }
      )
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    const json = await res.json();
    expect(json.eligible).toBe(false);
    expect(json.itemEligibility).toEqual({
      [TECNO_ID]: true,
      [IPHONE_ID]: false,
    });
    expect(json.podGroupSummary?.eligible).toBe(true);
  });

  it('fails closed with POD_CONFIGURATION_UNAVAILABLE when RPC errors', async () => {
    mocks.createAnonClient.mockReturnValue({
      rpc: vi.fn().mockResolvedValue({
        data: null,
        error: { message: 'db timeout' },
      }),
    });

    const res = await POST(
      new NextRequest(
        'http://localhost/api/storefront/pay-on-delivery/eligibility',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            merchantId: MERCHANT_ID,
            items: [{ productId: TECNO_ID, quantity: 1 }],
          }),
        }
      )
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.eligible).toBe(false);
    expect(json.reasonCode).toBe('POD_CONFIGURATION_UNAVAILABLE');
  });

  it('resolves destination country/state and forwards to RPC', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: {
        eligible: false,
        reasonCode: 'POD_LOCATION_INELIGIBLE',
        locationEligible: false,
        ineligibleProductIds: [],
        itemEligibility: { [TECNO_ID]: true },
        podGroupSummary: {
          eligible: false,
          reasonCode: 'POD_LOCATION_INELIGIBLE',
          subtotal: '320000.00',
          minimumProductSubtotal: null,
          maximumProductSubtotal: null,
          currency: 'NGN',
        },
      },
      error: null,
    });
    mocks.createAnonClient.mockReturnValue({ rpc });

    const res = await POST(
      new NextRequest(
        'http://localhost/api/storefront/pay-on-delivery/eligibility',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            merchantId: MERCHANT_ID,
            destination: {
              deliveryMethod: 'door',
              country: 'Nigeria',
              state: 'FCT - Abuja',
            },
            items: [{ productId: TECNO_ID, quantity: 1 }],
          }),
        }
      )
    );

    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith(
      'check_pay_on_delivery_catalog_eligibility_v1',
      expect.objectContaining({
        p_delivery_method: 'door',
        p_country_code: 'NG',
        p_subdivision_code: 'NG-FC',
      })
    );
    const json = await res.json();
    expect(json.eligible).toBe(false);
    expect(json.reasonCode).toBe('POD_LOCATION_INELIGIBLE');
    expect(json.locationEligible).toBe(false);
  });
});
