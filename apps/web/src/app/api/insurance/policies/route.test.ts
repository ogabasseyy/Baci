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

  it('mints sdkClaimToken only for active, unexpired, post-inspection policies', async () => {
    vi.stubEnv(
      'INSURANCE_SDK_CLAIM_TOKEN_SECRET',
      randomBytes(32).toString('hex')
    );
    const futureExpiry = new Date(Date.now() + 90 * 86_400_000).toISOString();
    const pastExpiry = '2024-01-01T00:00:00.000Z';
    const rpcMock = vi.fn().mockResolvedValue({ data: 1, error: null });

    const rows = [
      {
        id: 'pol-active-ok',
        order_id: 'ord-1',
        mycover_product_id: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
        mycover_policy_number: 'POL-OK',
        status: 'active',
        policy_expiry_date: futureExpiry,
        inspection_status: 'completed',
        inspection_link: null,
        claim_status: 'None',
        created_at: '2026-12-07T10:00:00Z',
      },
      {
        id: 'pol-processing',
        order_id: 'ord-1',
        mycover_product_id: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
        mycover_policy_number: 'POL-PROC',
        status: 'processing',
        policy_expiry_date: futureExpiry,
        inspection_status: 'completed',
        created_at: '2026-12-07T09:00:00Z',
      },
      {
        id: 'pol-inspection-pending',
        order_id: 'ord-1',
        mycover_product_id: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
        mycover_policy_number: 'POL-INSP',
        status: 'active',
        policy_expiry_date: futureExpiry,
        inspection_status: 'pending',
        inspection_link: 'https://mycover.ai/inspect',
        created_at: '2026-12-07T08:00:00Z',
      },
      {
        id: 'pol-date-expired',
        order_id: 'ord-1',
        mycover_product_id: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
        mycover_policy_number: 'POL-PAST',
        status: 'active',
        policy_expiry_date: pastExpiry,
        inspection_status: 'completed',
        created_at: '2026-12-07T07:00:00Z',
      },
      {
        id: 'pol-claim-closed',
        order_id: 'ord-1',
        mycover_product_id: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
        mycover_policy_number: 'POL-CLOSED',
        status: 'active',
        policy_expiry_date: futureExpiry,
        inspection_status: 'completed',
        claim_status: 'paid',
        created_at: '2026-12-07T06:00:00Z',
      },
      {
        id: 'pol-expired-status',
        order_id: 'ord-1',
        mycover_product_id: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
        mycover_policy_number: 'POL-EXP',
        status: 'expired',
        policy_expiry_date: futureExpiry,
        inspection_status: 'completed',
        created_at: '2026-12-07T05:00:00Z',
      },
    ];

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
                    id: 'ord-1',
                    order_number: 'ORD-1',
                    payment_status: 'paid',
                    shipping_status: 'delivered',
                    order_items: [],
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
          in: () => ({
            order: async () => ({ data: rows, error: null }),
          }),
        }),
      };
    });

    mockAuthenticateApiRequest.mockResolvedValue({
      user: { id: 'user-1', email: 'buyer@example.com' },
      supabase: { rpc: rpcMock, from: fromMock },
      error: null,
    });

    const req = {
      nextUrl: new URL('http://localhost/api/insurance/policies'),
      headers: new Headers(),
    } as unknown as NextRequest;

    const res = await GET(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    const byId = new Map<string, { sdkClaimToken: string | null }>(
      body.policies.map((p: { id: string; sdkClaimToken: string | null }) => [
        p.id,
        p,
      ])
    );

    expect(byId.get('pol-active-ok')?.sdkClaimToken).toMatch(/^v2\./);
    expect(
      verifySdkClaimToken(byId.get('pol-active-ok')?.sdkClaimToken)
        ?.policyNumber
    ).toBe('POL-OK');
    expect(byId.get('pol-processing')?.sdkClaimToken).toBeNull();
    expect(byId.get('pol-inspection-pending')?.sdkClaimToken).toBeNull();
    expect(byId.get('pol-date-expired')?.sdkClaimToken).toBeNull();
    expect(byId.get('pol-claim-closed')?.sdkClaimToken).toBeNull();
    expect(byId.get('pol-expired-status')?.sdkClaimToken).toBeNull();
  });

  it('returns 400 for invalid merchantId without querying Supabase', async () => {
    const rpcMock = vi.fn();
    const fromMock = vi.fn();
    mockAuthenticateApiRequest.mockResolvedValue({
      user: { id: 'user-1', email: 'buyer@example.com' },
      supabase: { rpc: rpcMock, from: fromMock },
      error: null,
    });

    const req = {
      nextUrl: new URL(
        'http://localhost/api/insurance/policies?merchantId=not-a-uuid'
      ),
      headers: new Headers(),
    } as unknown as NextRequest;

    const res = await GET(req);
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body).toEqual({ error: 'Invalid merchantId' });
    expect(rpcMock).not.toHaveBeenCalled();
    expect(fromMock).not.toHaveBeenCalled();
  });

  it('scopes linking RPC and customer query when a valid uuid merchantId is supplied', async () => {
    const validMerchantId = '11111111-1111-4111-8111-111111111111';
    const rpcMock = vi.fn().mockResolvedValue({ data: 0, error: null });
    const customerEqMerchantMock = vi.fn().mockResolvedValue({
      data: [],
      error: null,
    });
    const customerEqUserMock = vi.fn().mockReturnValue({
      eq: customerEqMerchantMock,
    });
    const fromMock = vi.fn().mockReturnValue({
      select: () => ({
        eq: customerEqUserMock,
      }),
    });

    mockAuthenticateApiRequest.mockResolvedValue({
      user: { id: 'user-1', email: 'buyer@example.com' },
      supabase: { rpc: rpcMock, from: fromMock },
      error: null,
    });

    const req = {
      nextUrl: new URL(
        `http://localhost/api/insurance/policies?merchantId=${validMerchantId}`
      ),
      headers: new Headers(),
    } as unknown as NextRequest;

    const res = await GET(req);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.policies).toEqual([]);
    expect(rpcMock).toHaveBeenCalledWith(
      'link_customer_legacy_insurance_policies',
      { p_merchant_id: validMerchantId }
    );
    expect(customerEqUserMock).toHaveBeenCalledWith('user_id', 'user-1');
    expect(customerEqMerchantMock).toHaveBeenCalledWith(
      'merchant_id',
      validMerchantId
    );
  });
});
