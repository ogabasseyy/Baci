import { afterEach, beforeEach, expect, it, vi } from 'vitest';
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

beforeEach(resetPostMocks);

afterEach(() => {
  vi.useRealTimers();
});

it('returns a conflict with the Wallet guidance when the customer already has a Santa plan', async () => {
  const productQuery = createProductQuery({
    data: simpleProductData(),
    error: null,
  });
  mockResolveCustomerSavingsContext.mockResolvedValue({
    customer: { id: 'customer-1' },
    merchant: { id: 'merchant-1' },
    supabase: {
      from: vi.fn(() => productQuery),
      rpc: createRoutedRpc({
        variantRows: [],
        create: {
          data: null,
          error: { code: 'P0001', message: 'SANTA_PLAN_EXISTS' },
        },
      }),
    },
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

  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({
    code: 'SANTA_PLAN_EXISTS',
    error: 'You already have a Santa challenge plan. Open Wallet to view it.',
  });
});
