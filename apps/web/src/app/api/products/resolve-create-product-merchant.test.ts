import type { SupabaseClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetMerchantForApiRequest } = vi.hoisted(() => ({
  mockGetMerchantForApiRequest: vi.fn(),
}));

vi.mock('@/lib/get-merchant-for-api-request', () => ({
  getMerchantForApiRequest: mockGetMerchantForApiRequest,
}));

import { resolveCreateProductMerchant } from './resolve-create-product-merchant';

const mockSupabase = {} as SupabaseClient;

describe('resolveCreateProductMerchant', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('passes a valid x-baci-merchant-id header to getMerchantForApiRequest', async () => {
    const requestedMerchantId = '123e4567-e89b-42d3-a456-426614174000';
    const context = { merchantId: requestedMerchantId, businessName: 'Store' };
    mockGetMerchantForApiRequest.mockResolvedValue(context);
    const request = new NextRequest('http://localhost/api/products', {
      method: 'POST',
      headers: { 'x-baci-merchant-id': requestedMerchantId },
    });

    const result = await resolveCreateProductMerchant(
      request,
      mockSupabase,
      'user-1'
    );

    expect(result).toEqual({ merchantContext: context, response: null });
    expect(mockGetMerchantForApiRequest).toHaveBeenCalledWith(
      mockSupabase,
      'user-1',
      { requestedMerchantId }
    );
  });

  it('rejects an invalid x-baci-merchant-id header with 400', async () => {
    const request = new NextRequest('http://localhost/api/products', {
      method: 'POST',
      headers: { 'x-baci-merchant-id': 'not-a-uuid' },
    });

    const result = await resolveCreateProductMerchant(
      request,
      mockSupabase,
      'user-1'
    );

    expect(result.merchantContext).toBeNull();
    expect(result.response?.status).toBe(400);
    expect(mockGetMerchantForApiRequest).not.toHaveBeenCalled();
  });

  it('returns 404 when no merchant context is found', async () => {
    mockGetMerchantForApiRequest.mockResolvedValue(null);
    const request = new NextRequest('http://localhost/api/products', {
      method: 'POST',
    });

    const result = await resolveCreateProductMerchant(
      request,
      mockSupabase,
      'user-1'
    );

    expect(result.merchantContext).toBeNull();
    expect(result.response?.status).toBe(404);
    expect(mockGetMerchantForApiRequest).toHaveBeenCalledWith(
      mockSupabase,
      'user-1'
    );
  });
});
