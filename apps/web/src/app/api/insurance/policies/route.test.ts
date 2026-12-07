// @vitest-environment node

import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockAuthenticateApiRequest = vi.fn();
vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: (...args: unknown[]) =>
    mockAuthenticateApiRequest(...args),
}));

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

import { GET } from './route';

describe('GET /api/insurance/policies', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns 401 when unauthenticated', async () => {
    mockAuthenticateApiRequest.mockResolvedValue({
      user: null,
      supabase: null,
      error: 'Unauthorized',
    });

    const req = new Request(
      'http://localhost/api/insurance/policies'
    ) as unknown as NextRequest;
    const res = await GET(req);
    expect(res.status).toBe(401);
  });

  it('links legacy policies and returns both active policies and Option B activatable items', async () => {
    const rpcMock = vi.fn().mockResolvedValue({ data: 1, error: null });
    const policyOrMock = vi.fn(async () => ({
      data: [
        {
          id: 'pol-legacy-1',
          order_id: null,
          order_item_id: null,
          mycover_policy_number: 'MCA-LEGACY-1',
          mycover_product_id: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
          status: 'active',
          source: 'mycover_import',
          policy_start_date: '2026-10-01',
          policy_expiry_date: '2027-10-01',
          premium_amount: 50_000,
          coverage_amount: 1_000_000,
          items_insured: { product_name: 'iPhone 15 Pro' },
          claim_status: null,
          claim_stage: null,
          claim_progress: null,
          claim_comment: null,
          certificate_url: null,
          provider_name: 'Sovereign Trust Insurance Plc',
          policy_type: 'gadget',
          claim_link: null,
          inspection_link: null,
          inspection_status: 'completed',
          activation_failure_reason: null,
        },
      ],
      error: null,
    }));
    const fromMock = vi.fn((table: string) => {
      if (table === 'customers') {
        return {
          select: () => ({
            eq: async () => ({
              data: [{ id: 'cust-1', merchant_id: 'merch-1' }],
              error: null,
            }),
          }),
        };
      }
      if (table === 'orders') {
        return {
          select: () => ({
            in: () => ({
              order: async () => ({
                data: [
                  {
                    id: 'order-1',
                    order_number: 'OG-2001',
                    payment_status: 'paid',
                    shipping_status: 'delivered',
                    delivered_at: '2026-12-01T10:00:00Z',
                    created_at: '2026-11-30T10:00:00Z',
                    fulfillment_details: { imei: '356938035643809' },
                    order_items: [
                      {
                        id: 'item-1',
                        product_id: 'prod-1',
                        name: 'iPhone 16 Pro',
                        variant_name: 'Black',
                        price: 1_500_000,
                        has_assurance: true,
                        assurance_fee: 75_000,
                        image_url: 'https://cdn.ogabassey.com/iphone.jpg',
                        fulfillment_data: null,
                      },
                    ],
                  },
                ],
                error: null,
              }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          order: () => ({
            or: policyOrMock,
          }),
        }),
      };
    });

    mockAuthenticateApiRequest.mockResolvedValue({
      user: { id: 'user-1' },
      supabase: { rpc: rpcMock, from: fromMock },
      error: null,
    });

    const req = {
      nextUrl: new URL('http://localhost/api/insurance/policies'),
      headers: new Headers(),
    } as unknown as NextRequest;

    const res = await GET(req);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(rpcMock).toHaveBeenCalledWith(
      'link_customer_legacy_insurance_policies',
      {}
    );
    expect(policyOrMock).toHaveBeenCalledWith(
      'customer_id.in.(cust-1),order_id.in.(order-1)'
    );
    expect(body.policies).toHaveLength(1);
    expect(body.policies[0].source).toBe('mycover_import');
    expect(body.policies[0].orderDelivered).toBe(true);
    expect(body.activatableItems).toHaveLength(1);
    expect(body.activatableItems[0].imei).toBe('356938035643809');
  });

  it('scopes policies by customer_id alone when customer has no orders yet', async () => {
    const rpcMock = vi.fn().mockResolvedValue({ data: 1, error: null });
    const policyInMock = vi.fn(async () => ({ data: [], error: null }));
    const fromMock = vi.fn((table: string) => {
      if (table === 'customers') {
        return {
          select: () => ({
            eq: async () => ({
              data: [{ id: 'cust-1', merchant_id: 'merch-1' }],
              error: null,
            }),
          }),
        };
      }
      if (table === 'orders') {
        return {
          select: () => ({
            in: () => ({
              order: async () => ({ data: [], error: null }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          order: () => ({
            in: policyInMock,
          }),
        }),
      };
    });

    mockAuthenticateApiRequest.mockResolvedValue({
      user: { id: 'user-1' },
      supabase: { rpc: rpcMock, from: fromMock },
      error: null,
    });

    const req = {
      nextUrl: new URL('http://localhost/api/insurance/policies'),
      headers: new Headers(),
    } as unknown as NextRequest;

    const res = await GET(req);
    expect(res.status).toBe(200);
    expect(policyInMock).toHaveBeenCalledWith('customer_id', ['cust-1']);
  });
});
