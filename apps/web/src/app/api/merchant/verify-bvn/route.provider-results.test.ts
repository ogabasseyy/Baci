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
  fullMatchResponse,
  makeRequest,
  makeSupabaseMock,
  noMatchResponse,
  validBvnBody,
} from './route.test-helpers';

describe('POST /api/merchant/verify-bvn provider results', () => {
  afterEach(() => vi.restoreAllMocks());

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(checkCsrfProtection).mockResolvedValue({ valid: true });
    vi.mocked(checkRateLimit).mockResolvedValue(true);
    vi.mocked(getMonnifyToken).mockResolvedValue('mock-token');
    vi.mocked(authenticateApiRequest).mockResolvedValue({
      user: { id: 'user-1' },
      error: null,
      supabase: makeSupabaseMock(),
    } as unknown as Awaited<ReturnType<typeof authenticateApiRequest>>);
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

  it('returns 200 with verified: true when Monnify returns FULL_MATCH', async () => {
    const supabaseMock = makeSupabaseMock();
    vi.mocked(authenticateApiRequest).mockResolvedValue({
      user: { id: 'user-1' },
      error: null,
      supabase: supabaseMock,
    } as unknown as Awaited<ReturnType<typeof authenticateApiRequest>>);
    vi.spyOn(global, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: async () => fullMatchResponse,
    } as Response);

    const res = await POST(makeRequest(validBvnBody));

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ verified: true });
    expect(supabaseMock.rpc).toHaveBeenCalledWith(
      'record_bvn_verification',
      expect.objectContaining({
        p_merchant_id: validBvnBody.merchantId,
        p_bvn: '12345678901',
      })
    );
  });

  it('records a verified BVN for the exact merchant selected by a multi-merchant owner', async () => {
    const supabaseMock = makeSupabaseMock();
    const selectedMerchantId = '22222222-2222-4222-8222-222222222222';
    vi.mocked(authenticateApiRequest).mockResolvedValue({
      user: { id: 'user-1' },
      error: null,
      supabase: supabaseMock,
    } as unknown as Awaited<ReturnType<typeof authenticateApiRequest>>);
    vi.mocked(getMerchantForApiRequest).mockResolvedValue({
      merchantId: selectedMerchantId,
      staffAccess: {
        isOwner: true,
        isStaff: false,
        permissions: { full_access: { all: true } },
        role: null,
      },
    });
    vi.spyOn(global, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: async () => fullMatchResponse,
    } as Response);

    const res = await POST(
      makeRequest({ ...validBvnBody, merchantId: selectedMerchantId })
    );

    expect(res.status).toBe(200);
    expect(getMerchantForApiRequest).toHaveBeenCalledWith(
      supabaseMock,
      'user-1',
      { requestedMerchantId: selectedMerchantId }
    );
    expect(supabaseMock.rpc).toHaveBeenCalledWith(
      'record_bvn_verification',
      expect.objectContaining({ p_merchant_id: selectedMerchantId })
    );
  });

  it('returns 200 with verified: false when Monnify returns NO_MATCH', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: async () => noMatchResponse,
    } as Response);

    const res = await POST(makeRequest(validBvnBody));

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ verified: false });
  });

  it('reports the mobile number mismatch from Monnify field-level results', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        requestSuccessful: true,
        responseBody: {
          name: { matchStatus: 'FULL_MATCH', matchPercentage: 100 },
          dateOfBirth: 'FULL_MATCH',
          mobileNo: 'NO_MATCH',
        },
      }),
    } as Response);

    const res = await POST(makeRequest(validBvnBody));

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      verified: false,
      mismatchFields: ['mobile_number'],
    });
  });

  it('accepts Monnify current-guide overall match responses', async () => {
    const supabaseMock = makeSupabaseMock();
    vi.mocked(authenticateApiRequest).mockResolvedValue({
      user: { id: 'user-1' },
      error: null,
      supabase: supabaseMock,
    } as unknown as Awaited<ReturnType<typeof authenticateApiRequest>>);
    vi.spyOn(global, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        requestSuccessful: true,
        responseBody: { bvnInformationMatch: true },
      }),
    } as Response);

    const res = await POST(makeRequest(validBvnBody));

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ verified: true });
    expect(supabaseMock.rpc).toHaveBeenCalledWith(
      'record_bvn_verification',
      expect.objectContaining({
        p_merchant_id: validBvnBody.merchantId,
      })
    );
  });

  it('accepts PARTIAL_MATCH on name at >= 60% when DOB and mobile are FULL_MATCH', async () => {
    const supabaseMock = makeSupabaseMock();
    vi.mocked(authenticateApiRequest).mockResolvedValue({
      user: { id: 'user-1' },
      error: null,
      supabase: supabaseMock,
    } as unknown as Awaited<ReturnType<typeof authenticateApiRequest>>);
    vi.spyOn(global, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        requestSuccessful: true,
        responseBody: {
          name: { matchStatus: 'PARTIAL_MATCH', matchPercentage: 67 },
          dateOfBirth: 'FULL_MATCH',
          mobileNo: 'FULL_MATCH',
        },
      }),
    } as Response);

    const res = await POST(makeRequest(validBvnBody));

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ verified: true });
    expect(supabaseMock.rpc).toHaveBeenCalledWith(
      'record_bvn_verification',
      expect.objectContaining({
        p_merchant_id: validBvnBody.merchantId,
        p_bvn: validBvnBody.bvn,
      })
    );
  });

  it('includes optional middleName in the Monnify verification payload', async () => {
    const fetchSpy = vi.spyOn(global, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: async () => fullMatchResponse,
    } as Response);

    const res = await POST(
      makeRequest({ ...validBvnBody, middleName: 'Emeka' })
    );

    expect(res.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('/api/v1/vas/bvn-details-match'),
      expect.objectContaining({
        body: expect.stringContaining('"name":"John Emeka Doe"'),
      })
    );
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

  it('logs non-PII mismatch diagnostics without exposing them in the response', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(global, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        requestSuccessful: true,
        responseBody: {
          name: {
            matchStatus: 'PARTIAL_MATCH',
            matchPercentage: 50,
            firstName: 'Provider First',
          },
          dateOfBirth: 'FULL_MATCH',
          mobileNo: 'NO_MATCH',
        },
      }),
    } as Response);

    const res = await POST(makeRequest(validBvnBody));

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      verified: false,
      mismatchFields: ['name', 'mobile_number'],
    });
    expect(body).not.toHaveProperty('diagnostics');
    expect(warnSpy).toHaveBeenCalledWith('verify-bvn: provider mismatch', {
      merchantId: validBvnBody.merchantId,
      mismatchFields: ['name', 'mobile_number'],
      nameStatus: 'PARTIAL_MATCH',
      nameMatchPercentage: 50,
      dateOfBirthStatus: 'FULL_MATCH',
      mobileNumberStatus: 'NO_MATCH',
    });
    const serializedWarning = JSON.stringify(warnSpy.mock.calls);
    expect(serializedWarning).not.toContain(validBvnBody.bvn);
    expect(serializedWarning).not.toContain(validBvnBody.firstName);
    expect(serializedWarning).not.toContain(validBvnBody.lastName);
    expect(serializedWarning).not.toContain(validBvnBody.dateOfBirth);
    expect(serializedWarning).not.toContain(validBvnBody.mobileNo);
  });
});
