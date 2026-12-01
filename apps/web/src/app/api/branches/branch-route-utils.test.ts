import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  authenticateApiRequest: vi.fn(),
  getMerchantForApiRequest: vi.fn(),
}));

vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: mocks.authenticateApiRequest,
}));

vi.mock('@/lib/get-merchant-for-api-request', () => ({
  getMerchantForApiRequest: mocks.getMerchantForApiRequest,
}));

import {
  authenticateAndResolveMerchant,
  mapBranchMutationError,
  parseRequestedMerchantId,
} from '@/app/api/branches/branch-route-utils';

const MERCHANT_ID = '123e4567-e89b-42d3-a456-426614174001';

function requestWithMerchant(value?: string) {
  return new NextRequest('https://usebaci.com/api/branches', {
    headers: value ? { 'x-baci-merchant-id': value } : undefined,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('parseRequestedMerchantId', () => {
  it('returns no merchant override when the header is missing', () => {
    expect(parseRequestedMerchantId(requestWithMerchant())).toEqual({
      merchantId: null,
      response: null,
    });
  });

  it('returns a 400 response for invalid merchant overrides', async () => {
    const result = parseRequestedMerchantId(requestWithMerchant('not-a-uuid'));

    expect(result.merchantId).toBeNull();
    expect(result.response?.status).toBe(400);
    await expect(result.response?.json()).resolves.toEqual({
      error: 'Invalid merchant context',
    });
  });

  it('returns a valid merchant override from the request header', () => {
    expect(parseRequestedMerchantId(requestWithMerchant(MERCHANT_ID))).toEqual({
      merchantId: MERCHANT_ID,
      response: null,
    });
  });
});

describe('mapBranchMutationError', () => {
  it('maps missing rows to 404', async () => {
    const response = mapBranchMutationError(
      { code: 'PGRST116', message: 'not found' },
      'Fallback'
    );

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      error: 'Branch not found',
    });
  });

  it('maps permission errors to 403', async () => {
    const response = mapBranchMutationError(
      { code: '42501', message: 'permission denied' },
      'Fallback'
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ error: 'Forbidden' });
  });

  it('maps database plan-gate failures to 402 requires_upgrade', async () => {
    const response = mapBranchMutationError(
      {
        code: 'requires_upgrade',
        message: 'Multi-branch support requires Baci Pro',
      },
      'Fallback'
    );

    expect(response.status).toBe(402);
    await expect(response.json()).resolves.toEqual({
      code: 'requires_upgrade',
      error: 'Multi-branch support requires Baci Pro',
    });

    const pgrstResponse = mapBranchMutationError(
      {
        code: 'PGRST',
        details: JSON.stringify({ status: 402 }),
        message: JSON.stringify({
          code: 'requires_upgrade',
          message: 'Multi-branch support requires Baci Pro',
        }),
      },
      'Fallback'
    );

    expect(pgrstResponse.status).toBe(402);
    await expect(pgrstResponse.json()).resolves.toEqual({
      code: 'requires_upgrade',
      error: 'Multi-branch support requires Baci Pro',
    });
  });

  it('maps last active branch guard failures to 409', async () => {
    const response = mapBranchMutationError(
      { code: '23514', message: 'Cannot deactivate the only active branch' },
      'Fallback'
    );

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      error: 'Cannot deactivate the only active branch',
    });
  });

  it('maps default branch unique conflicts to 409', async () => {
    const response = mapBranchMutationError(
      {
        code: '23505',
        constraint: 'idx_branches_one_active_default_per_merchant',
        message: 'duplicate key value violates unique constraint',
      },
      'Fallback'
    );

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      error: 'Default branch conflict',
    });
  });

  it('maps other unique conflicts to 409', async () => {
    const response = mapBranchMutationError(
      {
        code: '23505',
        constraint: 'branches_name_key',
        message: 'duplicate key value violates unique constraint',
      },
      'Fallback'
    );

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      error: 'Conflict',
    });
  });

  it('maps generic check violations to 400', async () => {
    const response = mapBranchMutationError(
      { code: '23514', message: 'Invalid branch assignment' },
      'Fallback'
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: 'Invalid branch mutation',
    });
  });

  it('uses the fallback for unknown and null errors', async () => {
    const unknownResponse = mapBranchMutationError(
      { code: 'XX000', message: 'unknown' },
      'Fallback'
    );
    const nullResponse = mapBranchMutationError(null, 'Fallback');

    expect(unknownResponse.status).toBe(500);
    await expect(unknownResponse.json()).resolves.toEqual({
      error: 'Fallback',
    });
    expect(nullResponse.status).toBe(500);
    await expect(nullResponse.json()).resolves.toEqual({ error: 'Fallback' });
  });
});

describe('authenticateAndResolveMerchant', () => {
  it('returns the scoped Supabase client and merchant context when auth succeeds', async () => {
    const supabase = {};
    const merchantContext = {
      merchantId: MERCHANT_ID,
      businessName: 'Baci Store',
    };
    mocks.authenticateApiRequest.mockResolvedValueOnce({
      error: null,
      supabase,
      user: { id: 'user-1' },
    });
    mocks.getMerchantForApiRequest.mockResolvedValueOnce(merchantContext);

    const result = await authenticateAndResolveMerchant(
      requestWithMerchant(MERCHANT_ID)
    );

    expect(result.response).toBeNull();
    expect(result.supabase).toBe(supabase);
    expect(result.merchantContext).toEqual(merchantContext);
  });

  it('returns merchant-not-found when the authenticated user has no merchant context', async () => {
    mocks.authenticateApiRequest.mockResolvedValueOnce({
      error: null,
      supabase: {},
      user: { id: 'user-1' },
    });
    mocks.getMerchantForApiRequest.mockResolvedValueOnce(null);

    const result = await authenticateAndResolveMerchant(
      requestWithMerchant(MERCHANT_ID)
    );

    expect(result.supabase).toBeNull();
    expect(result.merchantContext).toBeNull();
    expect(result.response?.status).toBe(404);
    await expect(result.response?.json()).resolves.toEqual({
      error: 'Merchant not found',
    });
  });

  it('returns a static unauthorized response for auth failures', async () => {
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    mocks.authenticateApiRequest.mockResolvedValueOnce({
      error: 'token contains sensitive detail',
      supabase: null,
      user: null,
    });

    try {
      const result = await authenticateAndResolveMerchant(
        requestWithMerchant()
      );

      expect(result.supabase).toBeNull();
      expect(result.merchantContext).toBeNull();
      expect(result.response?.status).toBe(401);
      await expect(result.response?.json()).resolves.toEqual({
        error: 'Unauthorized',
      });
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        '[Branches] Authentication failed'
      );
      expect(consoleErrorSpy).not.toHaveBeenCalledWith(
        expect.any(String),
        'token contains sensitive detail'
      );
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });
});
