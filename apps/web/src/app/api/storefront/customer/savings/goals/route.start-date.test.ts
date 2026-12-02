import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST } from './route';
import {
  createProductQuery,
  createRoutedRpc,
  mockResolveCustomerSavingsContext,
  postRequest,
  resetPostMocks,
  simpleProductData,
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

describe('savings goal start-date validation', () => {
  beforeEach(resetPostMocks);

  afterEach(() => {
    vi.useRealTimers();
  });

  const goalKey = 'a5bb8c9e-4c0e-4a2f-9c1d-7e6f5a4b3c2d';

  it.each([
    { kind: 'a new request', key: undefined, storedFingerprint: null },
    { kind: 'an uncertain retry', key: goalKey, storedFingerprint: null },
    {
      kind: 'a retry with a confirmed key conflict',
      key: goalKey,
      storedFingerprint: 'previous-request-fingerprint',
    },
  ])('rejects $kind dated before today in Lagos', async ({
    key,
    storedFingerprint,
  }) => {
    const rpc = vi.fn();
    const replayQuery = createProductQuery({
      data: storedFingerprint
        ? { goal_request_fingerprint: storedFingerprint }
        : null,
      error: null,
    });
    const from = vi.fn(() => replayQuery);
    mockResolveCustomerSavingsContext.mockResolvedValue({
      customer: { id: 'customer-1' },
      merchant: { id: 'merchant-1' },
      supabase: { from, rpc },
    });

    const response = await POST(
      postRequest({
        contributionAmount: 20000,
        contributionFrequency: 'daily',
        goalIdempotencyKey: key,
        maturityDate: '2026-06-30',
        merchantSlug: 'ogabassey',
        nonWithdrawableAccepted: true,
        productId: '00000000-0000-4000-8000-000000000101',
        sourceMode: 'manual',
        startDate: '2026-05-20',
        targetAmount: 800000,
        termsAccepted: true,
      })
    );

    expect(response.status).toBe(storedFingerprint ? 409 : 400);
    expect(await response.json()).toEqual({
      code: storedFingerprint
        ? 'SAVINGS_START_DATE_IN_PAST_KEY_CONFLICT'
        : 'SAVINGS_START_DATE_IN_PAST',
      error: 'Choose a start date of today or later.',
    });
    if (key) expect(from).toHaveBeenCalledWith('customer_savings_goals');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('replays a matching key after the start date has passed', async () => {
    vi.setSystemTime(new Date('2026-05-22T12:00:00Z'));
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
    // The product was archived after the first creation committed: the
    // catalogue lookup finds nothing, but the replay must still succeed.
    const archivedProductQuery = createProductQuery({
      data: null,
      error: null,
    });
    const rpc = vi.fn();
    const mockSupabase = {
      from: vi.fn((table: string) => {
        if (table === 'customer_savings_goals') return replayQuery;
        if (table === 'customer_wallets') return walletQuery;
        return archivedProductQuery;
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
        targetAmount: 800000,
        termsAccepted: true,
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual({
      contributionAmount: 20000,
      contributionFrequency: 'daily',
      contributionId: null,
      currentAmount: 20000,
      goalId: 'goal-replayed',
      goalStatus: 'active',
      success: true,
      walletBalance: 180000,
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    {
      rpcError: {
        code: 'P0001',
        message: 'mismatched_goal_idempotency_payload',
      },
      status: 409,
      error: 'mismatched_goal_idempotency_payload',
      code: 'P0001',
    },
    {
      rpcError: { code: '22023', message: 'savings_start_date_in_past' },
      status: 400,
      error: 'Choose a start date of today or later.',
      code: 'SAVINGS_START_DATE_IN_PAST',
    },
  ])('maps $rpcError.message to $status', async ({
    rpcError,
    status,
    error,
    code,
  }) => {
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
          error: rpcError,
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
    const body = await response.json();

    expect(response.status).toBe(status);
    expect(body).toEqual({ code, error });
  });
});
