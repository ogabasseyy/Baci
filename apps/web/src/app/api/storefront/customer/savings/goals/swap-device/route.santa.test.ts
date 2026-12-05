import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { logger } from '@/lib/logger';
import {
  createProductQuery,
  mockGetCustomerSavingsFeatureSettings,
  mockResolveCustomerSavingsContext,
  resetPostMocks,
  VARIANTS_RPC,
} from '../route-post.test-utils';
import { POST } from './route';

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn() } }));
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

const productId = '00000000-0000-4000-8000-000000000101';

function stubSwapResult({ data, error }: { data: unknown; error: unknown }) {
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
        name === VARIANTS_RPC ? { data: [], error: null } : { data, error }
      ),
    },
  });
}

function swapRequest() {
  return POST(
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
}

it('explains why the device on a Santa goal cannot be swapped during the campaign', async () => {
  stubSwapResult({
    data: null,
    error: { code: 'P0001', message: 'santa_savings_device_not_swappable' },
  });
  const response = await swapRequest();

  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({
    code: 'SANTA_DEVICE_SWAP_LOCKED',
    error: 'Your Santa Savings device stays fixed until the challenge closes.',
  });
  expect(logger.error).not.toHaveBeenCalled();
});

it.each([
  { code: '23514', message: 'Private swap detail', logged: { code: '23514' } },
  { code: 'PRIVATE_ERROR_CODE', message: 'Private swap detail', logged: {} },
  {
    code: 'P0001',
    message: 'savings_goal_not_found: private data',
    logged: { code: 'P0001' },
  },
  {
    code: '23514',
    message: 'savings_goal_not_swappable',
    logged: { code: '23514' },
  },
])('redacts unexpected swap RPC failures ($code)', async ({
  code,
  message,
  logged,
}) => {
  stubSwapResult({
    data: null,
    error: { code, message, details: 'Private value' },
  });
  const response = await swapRequest();
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({
    code: 'SAVINGS_DEVICE_SWAP_FAILED',
    error: 'Failed to swap savings device',
  });
  expect(logger.error).toHaveBeenCalledExactlyOnceWith({
    message: 'Failed to swap savings device',
    stage: 'swap_rpc',
    ...logged,
  });
});

it.each([
  {
    code: 'P0001',
    message: 'product_not_available_for_savings',
    publicCode: 'SAVINGS_DEVICE_PRODUCT_NOT_FOUND',
    status: 404,
  },
  {
    code: 'P0001',
    message: 'variant_not_available_for_savings',
    publicCode: 'SAVINGS_DEVICE_VARIANT_NOT_FOUND',
    status: 404,
  },
  {
    code: 'P0001',
    message: 'savings_goal_not_found',
    publicCode: 'SAVINGS_GOAL_NOT_FOUND',
    status: 404,
  },
  {
    code: 'P0001',
    message: 'savings_goal_not_swappable',
    publicCode: 'SAVINGS_GOAL_NOT_SWAPPABLE',
    status: 409,
  },
  {
    code: 'P0001',
    message: 'savings_goal_not_swappable_pending_transfer',
    publicCode: 'SAVINGS_GOAL_PENDING_TRANSFER',
    status: 409,
  },
  {
    code: 'P0001',
    message: 'target_amount_below_current_savings',
    publicCode: 'SAVINGS_DEVICE_BELOW_CURRENT_SAVINGS',
    status: 409,
  },
  {
    code: '22023',
    message: 'target_amount_must_be_positive',
    publicCode: 'SAVINGS_DEVICE_SWAP_INVALID',
    status: 400,
  },
  {
    code: '42501',
    message: 'not_authorized_for_customer_savings',
    publicCode: 'SAVINGS_DEVICE_SWAP_FORBIDDEN',
    status: 403,
  },
])('returns fixed shopper copy for $message', async ({
  code,
  message,
  publicCode,
  status,
}) => {
  stubSwapResult({ data: null, error: { code, message } });
  const response = await swapRequest();
  expect(response.status).toBe(status);
  const body = await response.json();
  expect(body).toEqual({ code: publicCode, error: expect.any(String) });
  expect(body.error).not.toContain(message);
  expect(logger.error).not.toHaveBeenCalled();
});

it('logs malformed swap RPC results without recording their contents', async () => {
  stubSwapResult({ data: [{ badResult: 'Private value' }], error: null });
  const response = await swapRequest();
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({
    error: 'Failed to swap savings device',
  });
  expect(logger.error).toHaveBeenCalledExactlyOnceWith({
    message: 'Failed to swap savings device',
    stage: 'swap_response',
  });
});

it('redacts errors thrown while loading savings settings', async () => {
  stubSwapResult({ data: null, error: null });
  mockGetCustomerSavingsFeatureSettings.mockRejectedValueOnce({
    code: '40001',
    message: 'Private feature detail',
  });
  const response = await swapRequest();
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({
    error: 'Failed to swap savings device',
  });
  expect(logger.error).toHaveBeenCalledExactlyOnceWith({
    message: 'Failed to swap savings device',
    stage: 'read_settings',
    code: '40001',
  });
});
