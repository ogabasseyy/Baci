import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/api-auth', () => ({ authenticateApiRequest: vi.fn() }));
vi.mock('@/lib/get-merchant-for-api-request', () => ({
  getMerchantForApiRequest: vi.fn(),
}));
vi.mock('@/lib/csrf', () => ({ checkCsrfProtection: vi.fn() }));
vi.mock('@/lib/rate-limiter', () => ({ checkRateLimit: vi.fn() }));
vi.mock('@/lib/monnify', () => ({ getMonnifyToken: vi.fn() }));

import { authenticateApiRequest } from '@/lib/api-auth';
import { checkCsrfProtection } from '@/lib/csrf';
import { getMerchantForApiRequest } from '@/lib/get-merchant-for-api-request';
import { getMonnifyToken } from '@/lib/monnify';
import { checkRateLimit } from '@/lib/rate-limiter';
import { POST } from './route';
import {
  makeRequest,
  makeSupabaseMock,
  validBvnBody,
} from './route.test-helpers';

describe('POST /api/merchant/verify-bvn verification status guard', () => {
  afterEach(() => vi.restoreAllMocks());

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(checkCsrfProtection).mockResolvedValue({ valid: true });
    vi.mocked(checkRateLimit).mockResolvedValue(true);
    vi.mocked(getMonnifyToken).mockResolvedValue('mock-token');
    vi.mocked(getMerchantForApiRequest).mockResolvedValue({
      merchantId: validBvnBody.merchantId,
      staffAccess: {
        isOwner: true,
        isStaff: false,
        permissions: { full_access: { all: true } },
        role: null,
      },
    });
  });

  it('short-circuits without calling Monnify or consuming provider quota when BVN is already verified', async () => {
    const supabaseMock = makeSupabaseMock(null, '08012345678', 'NG', {
      bvnVerified: true,
    });
    vi.mocked(authenticateApiRequest).mockResolvedValue({
      user: { id: 'user-1' },
      error: null,
      supabase: supabaseMock,
    } as unknown as Awaited<ReturnType<typeof authenticateApiRequest>>);
    const fetchSpy = vi.spyOn(global, 'fetch');

    const res = await POST(makeRequest(validBvnBody));

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      verified: true,
      alreadyVerified: true,
    });
    expect(getMonnifyToken).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(checkRateLimit).toHaveBeenCalledTimes(1);
    expect(checkRateLimit).toHaveBeenCalledWith(
      supabaseMock,
      'user-1',
      'verify-bvn-preflight',
      30,
      1
    );
  });

  it('fails closed with 500 when loading verification flags fails', async () => {
    const supabaseMock = makeSupabaseMock(null, '08012345678', 'NG', {
      flagsError: { message: 'db unavailable' },
    });
    vi.mocked(authenticateApiRequest).mockResolvedValue({
      user: { id: 'user-1' },
      error: null,
      supabase: supabaseMock,
    } as unknown as Awaited<ReturnType<typeof authenticateApiRequest>>);
    const fetchSpy = vi.spyOn(global, 'fetch');

    const res = await POST(makeRequest(validBvnBody));

    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({
      error: 'Unable to check BVN verification status',
    });
    expect(getMonnifyToken).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
