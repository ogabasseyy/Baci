import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getStorefrontFeatures: vi.fn(),
  createAnonClient: vi.fn(),
}));

vi.mock('@/lib/storefront/get-storefront-features', () => ({
  getStorefrontFeatures: mocks.getStorefrontFeatures,
}));
vi.mock('@/lib/supabase/anon', () => ({
  createAnonClient: mocks.createAnonClient,
}));
vi.mock('@/lib/redis', () => ({ getRedis: () => null }));

import {
  __resetRateLimitStoreForTesting,
  checkRateLimit,
} from '@/lib/rate-limit';

import { POST } from './route';

const MERCHANT_ID = '00000000-0000-4000-8000-000000000001';
const TECNO_ID = '00000000-0000-4000-8000-000000000010';
const IPHONE_ID = '00000000-0000-4000-8000-000000000011';

describe('POST /api/storefront/pay-on-delivery/eligibility', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetRateLimitStoreForTesting();
    mocks.getStorefrontFeatures.mockResolvedValue({
      status: 200,
      merchantId: MERCHANT_ID,
      features: {},
      degraded: false,
    });
  });

  it('counts each canonical request once and bounds all rewrite spellings before database access', async () => {
    const path = '/api/storefront/pay-on-delivery/eligibility';
    const makeRequest = (pathname: string) =>
      new NextRequest(`https://usebaci.com${pathname}`, {
        method: 'POST',
        headers: { 'x-real-ip': '192.0.2.1' },
        body: '{}',
      });
    // Invalid payloads must be rejected before any merchant or catalog reads.
    // Each normal request traverses both the public and handler checks.
    for (let i = 0; i < 49; i++) {
      const req = makeRequest(path);
      expect((await checkRateLimit(req)).allowed).toBe(true);
      expect((await POST(req)).status).toBe(400);
    }
    expect((await POST(makeRequest(`/shipping${path}`))).status).toBe(400);
    expect((await checkRateLimit(makeRequest(path))).allowed).toBe(true);
    for (const pathname of [path, `/shop${path}`, `/shipping${path}`]) {
      const response = await POST(makeRequest(pathname));
      expect(response.status).toBe(429);
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    }
    expect(mocks.getStorefrontFeatures).not.toHaveBeenCalled();
    expect(mocks.createAnonClient).not.toHaveBeenCalled();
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
