import { randomBytes } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockFrom = vi.fn();
const mockAuthGetUser = vi.fn();
vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: vi.fn(async () => {
    const res = await mockAuthGetUser();
    return {
      user: res?.data?.user ?? null,
      error: res?.data?.user ? null : 'Unauthorized',
      supabase: res?.data?.user ? { from: mockFrom } : null,
    };
  }),
}));

import { GET } from './route';

const ORDER_ID = '11111111-1111-4111-8111-111111111111';

const mockPolicyRow = {
  id: 'policy-db-1',
  order_id: ORDER_ID,
  mycover_policy_number: 'POL-2024-001',
  status: 'active',
  policy_start_date: '2024-01-01',
  policy_expiry_date: '2024-12-31',
  premium_amount: 25000,
  coverage_amount: 500000,
  items_insured: [{ description: 'iPhone 15 Pro', value: 500000, quantity: 1 }],
  claim_status: 'pending',
  certificate_url: 'https://mycover.ai/certificates/POL-2024-001.pdf',
  provider_name: 'Sovereign Trust Insurance Plc',
  policy_type: 'gadget',
  claim_link: 'https://mycover.ai/purchase?q=claim-token',
  inspection_link: 'https://mycover.ai/purchase?q=inspection-token',
  inspection_status: 'pending',
};

describe('GET /api/insurance/policy/[orderId] claim token gating', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthGetUser.mockResolvedValue({
      data: { user: { id: 'user-1' } },
      error: null,
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('gates sdkClaimToken strictly to claimable active unexpired policies', async () => {
    vi.stubEnv(
      'INSURANCE_SDK_CLAIM_TOKEN_SECRET',
      randomBytes(32).toString('hex')
    );
    const futureExpiry = new Date(Date.now() + 90 * 86_400_000).toISOString();
    const policies = [
      {
        ...mockPolicyRow,
        id: 'pol-claimable',
        mycover_product_id: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
        status: 'active',
        policy_expiry_date: futureExpiry,
        inspection_status: 'completed',
        inspection_link: null,
        claim_status: 'None',
      },
      {
        ...mockPolicyRow,
        id: 'pol-processing',
        mycover_product_id: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
        status: 'processing',
        policy_expiry_date: futureExpiry,
        inspection_status: 'completed',
        inspection_link: null,
        claim_status: 'None',
      },
      {
        ...mockPolicyRow,
        id: 'pol-inspection-pending',
        mycover_product_id: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
        status: 'active',
        policy_expiry_date: futureExpiry,
        inspection_status: 'pending',
        inspection_link: 'https://mycover.ai/inspect',
        claim_status: 'None',
      },
      {
        ...mockPolicyRow,
        id: 'pol-date-expired',
        mycover_product_id: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
        status: 'active',
        policy_expiry_date: '2024-01-01T00:00:00.000Z',
        inspection_status: 'completed',
        inspection_link: null,
        claim_status: 'None',
      },
    ];

    mockFrom.mockImplementation((table: string) => {
      if (table === 'customers') {
        return {
          select: () => ({
            eq: () =>
              Promise.resolve({ data: [{ id: 'customer-1' }], error: null }),
          }),
        };
      }
      if (table === 'orders') {
        return {
          select: () => ({
            eq: () => ({
              in: () => ({
                maybeSingle: () =>
                  Promise.resolve({
                    data: {
                      id: ORDER_ID,
                      order_number: 'ORD-100',
                      customer_id: 'customer-1',
                      shipping_status: 'delivered',
                      payment_status: 'paid',
                      order_items: [],
                    },
                    error: null,
                  }),
              }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => Promise.resolve({ data: policies, error: null }),
        }),
      };
    });

    const req = new Request(
      `http://localhost:3000/api/insurance/policy/${ORDER_ID}`,
      { method: 'GET' }
    ) as unknown as NextRequest;
    const response = await GET(req, {
      params: Promise.resolve({ orderId: ORDER_ID }),
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    const byId = new Map<string, { sdkClaimToken: string | null }>(
      body.policies.map((p: { id: string; sdkClaimToken: string | null }) => [
        p.id,
        p,
      ])
    );

    expect(byId.get('pol-claimable')?.sdkClaimToken).toMatch(/^v2\./);
    expect(byId.get('pol-processing')?.sdkClaimToken).toBeNull();
    expect(byId.get('pol-inspection-pending')?.sdkClaimToken).toBeNull();
    expect(byId.get('pol-date-expired')?.sdkClaimToken).toBeNull();
  });
});
