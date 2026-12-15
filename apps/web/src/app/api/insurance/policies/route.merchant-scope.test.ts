// @vitest-environment node

import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockAuthenticateApiRequest = vi.fn();
vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: (...args: unknown[]) =>
    mockAuthenticateApiRequest(...args),
}));

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

import { GET } from './route';

describe('GET /api/insurance/policies merchant scoping', () => {
  beforeEach(() => {
    vi.clearAllMocks();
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
