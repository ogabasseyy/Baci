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

describe('GET /api/insurance/policies claim token eligibility', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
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
});
