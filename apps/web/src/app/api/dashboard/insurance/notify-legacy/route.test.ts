// @vitest-environment node

import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockAuthenticateApiRequest = vi.fn();
const mockGetMerchantIdForApiUser = vi.fn();
const mockCheckCsrfProtection = vi.fn();
const mockNotifyLegacyPolicyholders = vi.fn();

vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: (...args: unknown[]) =>
    mockAuthenticateApiRequest(...args),
  getMerchantIdForApiUser: (...args: unknown[]) =>
    mockGetMerchantIdForApiUser(...args),
}));

vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: (...args: unknown[]) => mockCheckCsrfProtection(...args),
}));

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock('@/services/insurance-legacy-sync', () => ({
  notifyLegacyPolicyholders: (...args: unknown[]) =>
    mockNotifyLegacyPolicyholders(...args),
}));

import { POST } from './route';

describe('POST /api/dashboard/insurance/notify-legacy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthenticateApiRequest.mockResolvedValue({
      user: { id: 'user-1' },
      supabase: {
        from: () => ({
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  business_name: 'Ogabassey',
                  slug: 'ogabassey',
                  email: 'hello@ogabassey.com',
                  support_email: 'support@ogabassey.com',
                },
                error: null,
              }),
            }),
          }),
        }),
      },
      error: null,
    });
    mockCheckCsrfProtection.mockResolvedValue({ valid: true });
    mockGetMerchantIdForApiUser.mockResolvedValue('merch-1');
    mockNotifyLegacyPolicyholders.mockResolvedValue({
      candidates: 4,
      emailed: 4,
      pushed: 2,
      failed: 0,
    });
  });

  it('rejects unauthenticated requests', async () => {
    mockAuthenticateApiRequest.mockResolvedValue({
      user: null,
      supabase: null,
      error: 'Unauthorized',
    });

    const req = new Request(
      'http://localhost/api/dashboard/insurance/notify-legacy',
      { method: 'POST' }
    ) as unknown as NextRequest;
    const res = await POST(req);
    expect(res.status).toBe(401);
  });

  it('notifies legacy policyholders for merchant storefront', async () => {
    const req = new Request(
      'http://localhost/api/dashboard/insurance/notify-legacy',
      { method: 'POST' }
    ) as unknown as NextRequest;

    const res = await POST(req);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.summary.emailed).toBe(4);
    expect(mockNotifyLegacyPolicyholders).toHaveBeenCalledWith(
      expect.objectContaining({
        merchantId: 'merch-1',
        merchantName: 'Ogabassey',
        supportEmail: 'support@ogabassey.com',
      })
    );
  });
});
