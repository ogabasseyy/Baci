// @vitest-environment node

import { randomBytes } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockAuthenticateApiRequest = vi.fn();
vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: (...args: unknown[]) =>
    mockAuthenticateApiRequest(...args),
}));

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

import { verifySdkClaimToken } from '@/lib/insurance/sdk-claim-token';
import { GET } from './route';

describe('GET /api/insurance/policies', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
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
    const policyInCalls: [string, string[]][] = [];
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
                        name: 'Inspiron 15',
                        variant_name: 'Silver',
                        price: 75_000,
                        has_assurance: true,
                        assurance_fee: 3_750,
                        image_url: 'https://cdn.ogabassey.com/dell.jpg',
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
      if (table === 'products') {
        return {
          select: () => ({
            in: async () => ({
              data: [
                {
                  id: 'prod-1',
                  category: 'Laptops',
                  brand: 'Dell',
                },
              ],
              error: null,
            }),
          }),
        };
      }
      return {
        select: () => ({
          in: (column: string, values: string[]) => {
            policyInCalls.push([column, values]);
            return {
              order: async () => ({
                data:
                  column === 'customer_id'
                    ? [
                        {
                          id: 'pol-legacy-1',
                          created_at: '2026-10-01T10:00:00Z',
                          order_id: null,
                          order_item_id: null,
                          mycover_policy_number: 'MCA-LEGACY-1',
                          mycover_product_id:
                            'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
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
                      ]
                    : [
                        {
                          id: 'pol-legacy-1',
                          created_at: '2026-10-01T10:00:00Z',
                          order_id: null,
                          order_item_id: null,
                          mycover_policy_number: 'MCA-LEGACY-1',
                          mycover_product_id:
                            'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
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
                        {
                          id: 'pol-order-2',
                          created_at: '2026-12-01T12:00:00Z',
                          order_id: 'order-1',
                          order_item_id: 'item-existing',
                          mycover_policy_number: 'MCA-ORDER-2',
                          mycover_product_id:
                            'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
                          status: 'active',
                          source: 'customer_activation',
                          policy_start_date: '2026-12-01',
                          policy_expiry_date: '2027-12-01',
                          premium_amount: 25_000,
                          coverage_amount: 500_000,
                          items_insured: { product_name: 'iPad Air' },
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
              }),
            };
          },
        }),
      };
    });

    const claimSecret = randomBytes(32).toString('hex');
    vi.stubEnv('INSURANCE_SDK_CLAIM_TOKEN_SECRET', claimSecret);

    mockAuthenticateApiRequest.mockResolvedValue({
      user: { id: 'user-1', email: 'ada@example.com' },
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
    expect(policyInCalls).toEqual([
      ['customer_id', ['cust-1']],
      ['order_id', ['order-1']],
    ]);
    expect(body.policies).toHaveLength(2);
    expect(body.policies.map((p: { id: string }) => p.id)).toEqual([
      'pol-order-2',
      'pol-legacy-1',
    ]);
    expect(body.policies[0].orderDelivered).toBe(true);
    expect(verifySdkClaimToken(body.policies[0].sdkClaimToken)).toEqual({
      productId: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
      policyNumber: 'MCA-ORDER-2',
      email: 'ada@example.com',
    });
    expect(body.policies[1].source).toBe('mycover_import');
    expect(body.policies[1].orderDelivered).toBe(true);
    expect(body.activatableItems).toHaveLength(1);
    expect(body.activatableItems[0].imei).toBe('356938035643809');
    expect(body.activatableItems[0].deviceType).toBe('Laptop');
    expect(body.activatableItems[0].deviceMake).toBe('Dell');
  });

  it('scopes policies by customer_id alone when customer has no orders yet', async () => {
    const rpcMock = vi.fn().mockResolvedValue({ data: 1, error: null });
    const policyInMock = vi.fn(() => ({
      order: async () => ({ data: [], error: null }),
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
              order: async () => ({ data: [], error: null }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          in: policyInMock,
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
