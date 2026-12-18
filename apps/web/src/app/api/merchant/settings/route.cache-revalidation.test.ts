import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockCheckCsrfProtection = vi.fn();
const mockAuthenticateApiRequest = vi.fn();
const mockGetMerchantForApiRequest = vi.fn();
const mockHasPermission = vi.fn();
const mockRevalidateMerchant = vi.fn();
const mockRpc = vi.fn();
const DEFAULT_MERCHANT_ID = '11111111-1111-4111-8111-111111111111';

vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: (...args: unknown[]) => mockCheckCsrfProtection(...args),
}));

vi.mock('@/lib/cache-revalidation', () => ({
  revalidateMerchant: (...args: unknown[]) => mockRevalidateMerchant(...args),
}));

vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: (...args: unknown[]) =>
    mockAuthenticateApiRequest(...args),
  hasPermission: (...args: unknown[]) => mockHasPermission(...args),
}));

vi.mock('@/lib/get-merchant-for-api-request', () => ({
  getMerchantForApiRequest: (...args: unknown[]) =>
    mockGetMerchantForApiRequest(...args),
  toUserAccess: (context: { merchantId: string; staffAccess: object }) => ({
    merchantId: context.merchantId,
    ...context.staffAccess,
  }),
}));

const { PATCH } = await import('./route');

function createPatchRequest(body: Record<string, unknown>): NextRequest {
  return new Request('http://localhost/api/merchant/settings', {
    method: 'PATCH',
    body: JSON.stringify({ merchantId: DEFAULT_MERCHANT_ID, ...body }),
    headers: { 'Content-Type': 'application/json' },
  }) as unknown as NextRequest;
}

describe('PATCH /api/merchant/settings cache revalidation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckCsrfProtection.mockResolvedValue({ valid: true, response: null });
    mockAuthenticateApiRequest.mockResolvedValue({
      error: null,
      user: { id: 'user-1' },
      supabase: { rpc: mockRpc },
    });
    mockGetMerchantForApiRequest.mockResolvedValue({
      merchantId: DEFAULT_MERCHANT_ID,
      staffAccess: {
        isOwner: true,
        isStaff: false,
        permissions: {},
        role: 'owner',
      },
    });
    mockHasPermission.mockReturnValue(true);
    mockRpc.mockResolvedValue({
      data: { id: DEFAULT_MERCHANT_ID, slug: 'ogabassey' },
      error: null,
    });
  });

  it('revalidates the cached merchant snapshot after updating VAT settings', async () => {
    mockRpc.mockResolvedValueOnce({
      data: {
        id: DEFAULT_MERCHANT_ID,
        slug: 'ogabassey',
        vat_registration_status: 'registered',
      },
      error: null,
    });

    const response = await PATCH(
      createPatchRequest({ vat_registration_status: 'registered' })
    );

    expect(response.status).toBe(200);
    expect(mockRevalidateMerchant).toHaveBeenCalledWith(
      DEFAULT_MERCHANT_ID,
      'ogabassey'
    );
  });

  it('still returns 200 with undefined slug when merchant cache revalidation throws', async () => {
    const warnSpy = vi
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);
    mockRpc.mockResolvedValueOnce({
      data: {
        id: DEFAULT_MERCHANT_ID,
        vat_registration_status: 'not_registered',
      },
      error: null,
    });
    mockRevalidateMerchant.mockImplementationOnce(() => {
      throw new Error('cache unavailable');
    });

    const response = await PATCH(
      createPatchRequest({ vat_registration_status: 'not_registered' })
    );

    expect(response.status).toBe(200);
    expect(mockRevalidateMerchant).toHaveBeenCalledWith(
      DEFAULT_MERCHANT_ID,
      undefined
    );
    expect(warnSpy).toHaveBeenCalled();
  });

  it('keeps CSRF denial response intact', async () => {
    mockCheckCsrfProtection.mockResolvedValueOnce({
      valid: false,
      response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }),
    });

    const response = await PATCH(
      createPatchRequest({ vat_registration_status: 'registered' })
    );

    expect(response.status).toBe(403);
    expect(mockRevalidateMerchant).not.toHaveBeenCalled();
  });
});
