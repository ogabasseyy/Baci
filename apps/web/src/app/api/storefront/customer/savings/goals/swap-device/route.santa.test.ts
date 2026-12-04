import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createProductQuery,
  mockResolveCustomerSavingsContext,
  resetPostMocks,
  VARIANTS_RPC,
} from '../route-post.test-utils';
import { POST } from './route';

vi.mock('@/lib/api-auth', async () => ({
  authenticateApiRequest: (await import('../route-post.test-utils'))
    .mockAuthenticateApiRequest,
}));

vi.mock('@/lib/csrf', async () => ({
  checkCsrfProtection: (await import('../route-post.test-utils'))
    .mockCheckCsrfProtection,
}));

vi.mock('@/app/api/storefront/customer/savings/shared', async () => {
  const fixtures = await import('../route-post.test-utils');
  return {
    getCustomerSavingsFeatureSettings:
      fixtures.mockGetCustomerSavingsFeatureSettings,
    resolveCustomerSavingsContext: fixtures.mockResolveCustomerSavingsContext,
  };
});

beforeEach(resetPostMocks);

afterEach(() => {
  vi.useRealTimers();
});

it('explains why the device on a Santa goal cannot be swapped during the campaign', async () => {
  const productId = '00000000-0000-4000-8000-000000000101';
  const productQuery = createProductQuery({
    data: {
      id: productId,
      name: 'QA device',
      price: 700000,
      images: [],
      condition: 'new',
    },
    error: null,
  });
  mockResolveCustomerSavingsContext.mockResolvedValue({
    merchant: { id: 'qa-merchant' },
    customer: { id: 'qa-shopper' },
    supabase: {
      from: vi.fn(() => productQuery),
      rpc: vi.fn(async (name: string) =>
        name === VARIANTS_RPC
          ? { data: [], error: null }
          : {
              data: null,
              error: { message: 'santa_savings_device_not_swappable' },
            }
      ),
    },
  });

  const response = await POST(
    new NextRequest(
      'http://localhost:3000/api/storefront/customer/savings/goals/swap-device',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          goalId: '00000000-0000-4000-8000-000000000201',
          merchantSlug: 'ogabassey',
          productId,
        }),
      }
    )
  );

  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({
    code: 'SANTA_DEVICE_SWAP_LOCKED',
    error: 'Your Santa Savings device stays fixed until the challenge closes.',
  });
});
