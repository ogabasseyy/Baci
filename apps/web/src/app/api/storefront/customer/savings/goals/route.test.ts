import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST } from './route';
import {
  createProductQuery,
  createRoutedRpc,
  createRpcCalls,
  mockGetCustomerSavingsFeatureSettings,
  mockResolveCustomerSavingsContext,
  postRequest,
  resetPostMocks,
  simpleProductData,
  VARIANTS_RPC,
} from './route-post.test-utils';

vi.mock('@/lib/api-auth', async () => ({
  authenticateApiRequest: (await import('./route-post.test-utils'))
    .mockAuthenticateApiRequest,
}));

vi.mock('@/lib/csrf', async () => ({
  checkCsrfProtection: (await import('./route-post.test-utils'))
    .mockCheckCsrfProtection,
}));

vi.mock('@/app/api/storefront/customer/savings/shared', async () => {
  const fixtures = await import('./route-post.test-utils');
  return {
    getCustomerSavingsFeatureSettings:
      fixtures.mockGetCustomerSavingsFeatureSettings,
    getSavingsIdentifierParams: fixtures.getSavingsIdentifierParams,
    resolveCustomerSavingsContext: fixtures.mockResolveCustomerSavingsContext,
  };
});

function rawPostRequest(body: string) {
  return new NextRequest(
    'http://localhost:3000/api/storefront/customer/savings/goals',
    {
      body,
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
    }
  );
}

describe('/api/storefront/customer/savings/goals', () => {
  beforeEach(resetPostMocks);

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns 403 on POST when savings feature is disabled', async () => {
    mockResolveCustomerSavingsContext.mockResolvedValue({
      customer: { id: 'customer-1' },
      merchant: { id: 'merchant-1' },
      supabase: { rpc: vi.fn() },
    });
    mockGetCustomerSavingsFeatureSettings.mockResolvedValue({
      autoDebitEnabled: true,
      paystackEnabled: true,
      savingsEnabled: false,
    });

    const response = await POST(
      postRequest({
        contributionAmount: 20000,
        contributionFrequency: 'daily',
        maturityDate: '2026-06-30',
        merchantSlug: 'ogabassey',
        nonWithdrawableAccepted: true,
        productId: '00000000-0000-4000-8000-000000000101',
        sourceMode: 'manual',
        startDate: '2026-05-21',
        targetAmount: 800000,
        termsAccepted: true,
      })
    );
    const body = await response.json();

    expect(response.status).toBe(403);
    expect(body.code).toBe('CUSTOMER_SAVINGS_DISABLED');
  });

  it('returns 400 for invalid POST goal input', async () => {
    const response = await POST(
      postRequest({
        contributionAmount: 0,
        merchantSlug: 'ogabassey',
        sourceMode: 'manual',
      })
    );
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error).toBe('Invalid input');
    expect(mockResolveCustomerSavingsContext).not.toHaveBeenCalled();
  });

  it('returns 400 for malformed POST JSON', async () => {
    const response = await POST(rawPostRequest('{'));
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body).toEqual({
      code: 'MALFORMED_JSON',
      error: 'Malformed JSON',
    });
    expect(mockResolveCustomerSavingsContext).not.toHaveBeenCalled();
  });

  it('creates a savings goal on POST', async () => {
    const productQuery = createProductQuery({
      data: simpleProductData(),
      error: null,
    });
    const mockSupabase = {
      from: vi.fn(() => productQuery),
      rpc: createRoutedRpc({
        variantRows: [],
        create: {
          data: [
            {
              contribution_id: 'contrib-1',
              current_amount: '20000',
              goal_id: 'goal-1',
              goal_status: 'active',
              success: true,
              wallet_balance: '180000',
            },
          ],
          error: null,
        },
      }),
    };

    mockResolveCustomerSavingsContext.mockResolvedValue({
      customer: { id: 'customer-1' },
      merchant: { id: 'merchant-1' },
      supabase: mockSupabase,
    });

    const response = await POST(
      postRequest({
        contributionAmount: 20000,
        contributionFrequency: 'daily',
        initialContributionAmount: 20000,
        maturityDate: '2026-06-30',
        merchantSlug: 'ogabassey',
        nonWithdrawableAccepted: true,
        productId: '00000000-0000-4000-8000-000000000101',
        sourceMode: 'manual',
        startDate: '2026-05-21',
        targetAmount: 800000,
        termsAccepted: true,
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(mockSupabase.rpc).toHaveBeenCalledWith(
      'create_customer_savings_goal',
      expect.objectContaining({
        p_customer_id: 'customer-1',
        p_merchant_id: 'merchant-1',
        p_product_snapshot: expect.objectContaining({
          name: 'iPhone 13 Pro Max',
          selectionStatus: 'exact',
          variantId: null,
        }),
        p_target_amount: 800000,
        p_variant_id: null,
      })
    );
    expect(body).toEqual({
      contributionAmount: 20000,
      contributionFrequency: 'daily',
      contributionId: 'contrib-1',
      currentAmount: 20000,
      goalId: 'goal-1',
      goalStatus: 'active',
      success: true,
      walletBalance: 180000,
    });
  });

  it('passes the client goal idempotency key to the creation RPC', async () => {
    const productQuery = createProductQuery({
      data: simpleProductData(),
      error: null,
    });
    const mockSupabase = {
      from: vi.fn(() => productQuery),
      rpc: createRoutedRpc({
        variantRows: [],
        create: {
          data: [
            {
              contribution_id: 'contrib-1',
              current_amount: '20000',
              goal_id: 'goal-1',
              goal_status: 'active',
              success: true,
              wallet_balance: '180000',
            },
          ],
          error: null,
        },
      }),
    };

    mockResolveCustomerSavingsContext.mockResolvedValue({
      customer: { id: 'customer-1' },
      merchant: { id: 'merchant-1' },
      supabase: mockSupabase,
    });

    const response = await POST(
      postRequest({
        contributionAmount: 20000,
        contributionFrequency: 'daily',
        goalIdempotencyKey: 'a5bb8c9e-4c0e-4a2f-9c1d-7e6f5a4b3c2d',
        initialContributionAmount: 20000,
        maturityDate: '2026-06-30',
        merchantSlug: 'ogabassey',
        nonWithdrawableAccepted: true,
        productId: '00000000-0000-4000-8000-000000000101',
        sourceMode: 'manual',
        startDate: '2026-05-21',
        targetAmount: 800000,
        termsAccepted: true,
      })
    );

    expect(response.status).toBe(200);
    expect(mockSupabase.rpc).toHaveBeenCalledWith(
      'create_customer_savings_goal',
      expect.objectContaining({
        p_goal_idempotency_key: 'a5bb8c9e-4c0e-4a2f-9c1d-7e6f5a4b3c2d',
      })
    );
  });

  it.each([
    [
      'XX000',
      'database unavailable',
      500,
      'XX000',
      'Failed to create savings goal',
    ],
    [
      'P0001',
      'SANTA_PLAN_EXISTS',
      409,
      'SANTA_PLAN_EXISTS',
      'You already have a Santa challenge plan. Open Wallet to view it.',
    ],
  ])('maps a create-goal RPC error %s %s to HTTP %s', async (code, message, status, responseCode, error) => {
    const productQuery = createProductQuery({
      data: simpleProductData(),
      error: null,
    });
    const mockSupabase = {
      from: vi.fn(() => productQuery),
      rpc: createRoutedRpc({
        variantRows: [],
        create: {
          data: null,
          error: {
            code,
            message,
          },
        },
      }),
    };

    mockResolveCustomerSavingsContext.mockResolvedValue({
      customer: { id: 'customer-1' },
      merchant: { id: 'merchant-1' },
      supabase: mockSupabase,
    });

    const response = await POST(
      postRequest({
        contributionAmount: 20000,
        contributionFrequency: 'daily',
        maturityDate: '2026-06-30',
        merchantSlug: 'ogabassey',
        nonWithdrawableAccepted: true,
        productId: '00000000-0000-4000-8000-000000000101',
        sourceMode: 'manual',
        startDate: '2026-05-21',
        targetAmount: 800000,
        termsAccepted: true,
      })
    );
    const body = await response.json();

    expect(response.status).toBe(status);
    expect(body).toEqual({
      code: responseCode,
      error,
    });
  });

  it('maps RPC conflicts to 409 when initial contribution exceeds wallet balance', async () => {
    const productQuery = createProductQuery({
      data: simpleProductData(),
      error: null,
    });
    const mockSupabase = {
      from: vi.fn(() => productQuery),
      rpc: createRoutedRpc({
        variantRows: [],
        create: {
          data: null,
          error: {
            code: 'P0001',
            message: 'insufficient_wallet_balance',
          },
        },
      }),
    };

    mockResolveCustomerSavingsContext.mockResolvedValue({
      customer: { id: 'customer-1' },
      merchant: { id: 'merchant-1' },
      supabase: mockSupabase,
    });

    const response = await POST(
      postRequest({
        contributionAmount: 20000,
        contributionFrequency: 'daily',
        initialContributionAmount: 20000,
        maturityDate: '2026-06-30',
        merchantSlug: 'ogabassey',
        nonWithdrawableAccepted: true,
        productId: '00000000-0000-4000-8000-000000000101',
        sourceMode: 'manual',
        startDate: '2026-05-21',
        targetAmount: 800000,
        termsAccepted: true,
      })
    );
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.error).toBe('insufficient_wallet_balance');
  });

  it('rejects creating a multi-variant savings goal without an exact variant', async () => {
    const productQuery = createProductQuery({
      data: simpleProductData(),
      error: null,
    });
    const mockSupabase = {
      from: vi.fn(() => productQuery),
      rpc: createRoutedRpc({
        variantRows: [
          {
            attributes: { storage: '256GB' },
            id: '00000000-0000-4000-8000-000000000102',
            price_override: '850000',
            product_id: '00000000-0000-4000-8000-000000000101',
          },
        ],
        create: { data: null, error: null },
      }),
    };
    mockResolveCustomerSavingsContext.mockResolvedValue({
      customer: { id: 'customer-1' },
      merchant: { id: 'merchant-1' },
      supabase: mockSupabase,
    });

    const response = await POST(
      postRequest({
        contributionAmount: 20000,
        contributionFrequency: 'daily',
        maturityDate: '2026-06-30',
        merchantSlug: 'ogabassey',
        nonWithdrawableAccepted: true,
        productId: '00000000-0000-4000-8000-000000000101',
        sourceMode: 'manual',
        startDate: '2026-05-21',
        targetAmount: 850000,
        termsAccepted: true,
      })
    );
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.code).toBe('SAVINGS_DEVICE_VARIANT_REQUIRED');
    expect(createRpcCalls(mockSupabase.rpc)).toHaveLength(0);
  });

  it('persists the selected variant snapshot and rejects a stale lower price', async () => {
    const productQuery = createProductQuery({
      data: simpleProductData(),
      error: null,
    });
    const mockSupabase = {
      from: vi.fn(() => productQuery),
      rpc: createRoutedRpc({
        variantRows: [
          {
            attributes: { storage: '256GB' },
            condition: 'used',
            id: '00000000-0000-4000-8000-000000000102',
            price_override: '850000',
            primary_image: 'https://cdn.example.com/iphone-256.jpg',
            product_id: '00000000-0000-4000-8000-000000000101',
          },
        ],
        create: { data: null, error: null },
      }),
    };
    mockResolveCustomerSavingsContext.mockResolvedValue({
      customer: { id: 'customer-1' },
      merchant: { id: 'merchant-1' },
      supabase: mockSupabase,
    });

    const staleResponse = await POST(
      postRequest({
        contributionAmount: 20000,
        contributionFrequency: 'daily',
        maturityDate: '2026-06-30',
        merchantSlug: 'ogabassey',
        nonWithdrawableAccepted: true,
        productId: '00000000-0000-4000-8000-000000000101',
        sourceMode: 'manual',
        startDate: '2026-05-21',
        targetAmount: 800000,
        termsAccepted: true,
        variantId: '00000000-0000-4000-8000-000000000102',
      })
    );

    expect(staleResponse.status).toBe(409);
    expect((await staleResponse.json()).code).toBe(
      'SAVINGS_DEVICE_PRICE_STALE'
    );
    expect(createRpcCalls(mockSupabase.rpc)).toHaveLength(0);

    mockSupabase.rpc.mockImplementation((fn: string) => {
      if (fn === VARIANTS_RPC) {
        return Promise.resolve({
          data: [
            {
              attributes: { storage: '256GB' },
              condition: 'used',
              id: '00000000-0000-4000-8000-000000000102',
              price_override: '850000',
              primary_image: 'https://cdn.example.com/iphone-256.jpg',
              product_id: '00000000-0000-4000-8000-000000000101',
            },
          ],
          error: null,
        });
      }
      return Promise.resolve({
        data: [
          {
            contribution_id: 'contrib-1',
            current_amount: '20000',
            goal_id: 'goal-1',
            goal_status: 'active',
            success: true,
            wallet_balance: '180000',
          },
        ],
        error: null,
      });
    });

    const response = await POST(
      postRequest({
        contributionAmount: 20000,
        contributionFrequency: 'daily',
        maturityDate: '2026-06-30',
        merchantSlug: 'ogabassey',
        nonWithdrawableAccepted: true,
        productId: '00000000-0000-4000-8000-000000000101',
        sourceMode: 'manual',
        startDate: '2026-05-21',
        targetAmount: 850000,
        termsAccepted: true,
        variantId: '00000000-0000-4000-8000-000000000102',
      })
    );

    expect(response.status).toBe(200);
    expect(mockSupabase.rpc).toHaveBeenCalledWith(
      'create_customer_savings_goal',
      expect.objectContaining({
        p_product_snapshot: expect.objectContaining({
          selectionStatus: 'exact',
          variantId: '00000000-0000-4000-8000-000000000102',
          variantLabel: 'Storage: 256GB',
        }),
        p_target_amount: 850000,
        p_variant_id: '00000000-0000-4000-8000-000000000102',
      })
    );
  });

  it('replays a matching key even after the merchant disables savings', async () => {
    const replayQuery = createProductQuery({
      data: {
        contribution_amount: '20000',
        contribution_frequency: 'daily',
        current_amount: '20000',
        goal_request_fingerprint:
          'b038898be1566e0d2b0fd10db2d735512d4d6adaace349e981cd690dd42b76fa',
        id: 'goal-replayed',
        status: 'active',
      },
      error: null,
    });
    const walletQuery = createProductQuery({
      data: { available_balance: '180000' },
      error: null,
    });
    const rpc = vi.fn();
    const mockSupabase = {
      from: vi.fn((table: string) => {
        if (table === 'customer_savings_goals') return replayQuery;
        if (table === 'customer_wallets') return walletQuery;
        throw new Error(`unexpected table ${table}`);
      }),
      rpc,
    };
    mockResolveCustomerSavingsContext.mockResolvedValue({
      customer: { id: 'customer-1' },
      merchant: { id: 'merchant-1' },
      supabase: mockSupabase,
    });
    mockGetCustomerSavingsFeatureSettings.mockResolvedValue({
      autoDebitEnabled: false,
      paystackEnabled: true,
      savingsEnabled: false,
    });

    const response = await POST(
      postRequest({
        contributionAmount: 20000,
        contributionFrequency: 'daily',
        goalIdempotencyKey: 'a5bb8c9e-4c0e-4a2f-9c1d-7e6f5a4b3c2d',
        initialContributionAmount: 20000,
        maturityDate: '2026-06-30',
        merchantSlug: 'ogabassey',
        nonWithdrawableAccepted: true,
        productId: '00000000-0000-4000-8000-000000000101',
        sourceMode: 'manual',
        startDate: '2026-05-21',
        targetAmount: 800000,
        termsAccepted: true,
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.goalId).toBe('goal-replayed');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('falls through to creation when the replayed payload changed', async () => {
    const replayQuery = createProductQuery({
      data: {
        contribution_amount: '20000',
        contribution_frequency: 'daily',
        current_amount: '20000',
        goal_request_fingerprint: 'other-fingerprint',
        id: 'goal-stale',
        status: 'active',
      },
      error: null,
    });
    const productQuery = createProductQuery({
      data: simpleProductData(),
      error: null,
    });
    const rpc = createRoutedRpc({
      variantRows: [],
      create: {
        data: [
          {
            contribution_id: 'contrib-1',
            current_amount: '20000',
            goal_id: 'goal-1',
            goal_status: 'active',
            success: true,
            wallet_balance: '180000',
          },
        ],
        error: null,
      },
    });
    const mockSupabase = {
      from: vi.fn((table: string) => {
        if (table === 'customer_savings_goals') return replayQuery;
        return productQuery;
      }),
      rpc,
    };
    mockResolveCustomerSavingsContext.mockResolvedValue({
      customer: { id: 'customer-1' },
      merchant: { id: 'merchant-1' },
      supabase: mockSupabase,
    });

    const response = await POST(
      postRequest({
        contributionAmount: 20000,
        contributionFrequency: 'daily',
        goalIdempotencyKey: 'a5bb8c9e-4c0e-4a2f-9c1d-7e6f5a4b3c2d',
        initialContributionAmount: 20000,
        maturityDate: '2026-06-30',
        merchantSlug: 'ogabassey',
        nonWithdrawableAccepted: true,
        productId: '00000000-0000-4000-8000-000000000101',
        sourceMode: 'manual',
        startDate: '2026-05-21',
        targetAmount: 900000,
        termsAccepted: true,
      })
    );

    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith(
      'create_customer_savings_goal',
      expect.objectContaining({
        p_goal_idempotency_key: 'a5bb8c9e-4c0e-4a2f-9c1d-7e6f5a4b3c2d',
        p_request_fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
      })
    );
  });
});
