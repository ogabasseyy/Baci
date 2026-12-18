// @vitest-environment node

import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';

const mockAuthenticate = vi.fn();
const mockCsrf = vi.fn();
const mockGetMerchant = vi.fn();
const mockToUserAccess = vi.fn();
const mockHasPermission = vi.fn();
const mockRenewPolicy = vi.fn();

vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: (...args: unknown[]) => mockAuthenticate(...args),
}));

vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: (...args: unknown[]) => mockCsrf(...args),
}));

vi.mock('@/lib/get-merchant-for-api-request', () => ({
  getMerchantForApiRequest: (...args: unknown[]) => mockGetMerchant(...args),
  toUserAccess: (...args: unknown[]) => mockToUserAccess(...args),
}));

vi.mock('@/lib/api-permissions', () => ({
  hasPermission: (...args: unknown[]) => mockHasPermission(...args),
}));

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock('@/services/insurance-renewal', async (importOriginal) => {
  const actual =
    (await importOriginal()) as typeof import('@/services/insurance-renewal');
  return {
    InsuranceRenewalError: actual.InsuranceRenewalError,
    renewMerchantInsurancePolicy: (...args: unknown[]) =>
      mockRenewPolicy(...args),
  };
});

function makeRequest(
  body: unknown,
  headers: Record<string, string> = {}
): NextRequest {
  return {
    json: async () => body,
    headers: new Headers(headers),
  } as unknown as NextRequest;
}

describe('POST /api/dashboard/insurance/renew', () => {
  const validPolicyId = '11111111-1111-4111-8111-111111111111';

  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthenticate.mockResolvedValue({
      user: { id: 'user-1' },
      supabase: {},
    });
    mockCsrf.mockResolvedValue({ valid: true });
    mockGetMerchant.mockResolvedValue({ merchantId: 'merch-1' });
    mockToUserAccess.mockReturnValue({ role: 'owner' });
    mockHasPermission.mockReturnValue(true);
    mockRenewPolicy.mockResolvedValue({
      success: true,
      pending: false,
      policyId: validPolicyId,
      newExpiryDate: '2027-12-30T00:00:00Z',
      certificateUrl: 'https://mycover.ai/cert.pdf',
    });
  });

  it('rejects unauthenticated requests and CSRF/permission failures', async () => {
    mockAuthenticate.mockResolvedValueOnce({ error: 'Unauthorized' });
    expect((await POST(makeRequest({}))).status).toBe(401);

    mockHasPermission.mockReturnValueOnce(false);
    expect((await POST(makeRequest({ policyId: validPolicyId }))).status).toBe(
      403
    );
  });

  it('validates input with Zod and invokes renewMerchantInsurancePolicy', async () => {
    expect((await POST(makeRequest({ policyId: 'bad' }))).status).toBe(400);
    expect((await POST(makeRequest({ policyId: validPolicyId }))).status).toBe(
      400
    );

    const previewRes = await POST(
      makeRequest({ policyId: validPolicyId, previewOnly: true })
    );
    expect(previewRes.status).toBe(200);
    expect(mockRenewPolicy).toHaveBeenCalledWith(expect.anything(), 'merch-1', {
      policyId: validPolicyId,
      previewOnly: true,
    });

    const bodyKeyRes = await POST(
      makeRequest({
        policyId: validPolicyId,
        previewOnly: false,
        idempotencyKey: 'renew-req-12345',
      })
    );
    expect(bodyKeyRes.status).toBe(200);
    expect(mockRenewPolicy).toHaveBeenCalledWith(expect.anything(), 'merch-1', {
      policyId: validPolicyId,
      previewOnly: false,
      idempotencyKey: 'renew-req-12345',
    });

    const headerKeyRes = await POST(
      makeRequest(
        { policyId: validPolicyId },
        { 'idempotency-key': 'renew-hdr-67890' }
      )
    );
    expect(headerKeyRes.status).toBe(200);
    expect(mockRenewPolicy).toHaveBeenCalledWith(expect.anything(), 'merch-1', {
      policyId: validPolicyId,
      previewOnly: false,
      idempotencyKey: 'renew-hdr-67890',
    });
  });
});
