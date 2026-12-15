// @vitest-environment node

import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockAuthenticateApiRequest = vi.fn();
const mockGetMerchantForApiRequest = vi.fn();
const mockToUserAccess = vi.fn();
const mockHasPermission = vi.fn();
const mockCheckCsrfProtection = vi.fn();
const mockSendExpiringAssuranceReminders = vi.fn();

vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: (...args: unknown[]) =>
    mockAuthenticateApiRequest(...args),
}));

vi.mock('@/lib/get-merchant-for-api-request', () => ({
  getMerchantForApiRequest: (...args: unknown[]) =>
    mockGetMerchantForApiRequest(...args),
  toUserAccess: (...args: unknown[]) => mockToUserAccess(...args),
}));

vi.mock('@/lib/api-permissions', () => ({
  hasPermission: (...args: unknown[]) => mockHasPermission(...args),
}));

vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: (...args: unknown[]) => mockCheckCsrfProtection(...args),
}));

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock('@/services/insurance-expiry-reminders', () => ({
  sendExpiringAssuranceReminders: (...args: unknown[]) =>
    mockSendExpiringAssuranceReminders(...args),
}));

import { POST } from './route';

describe('POST /api/dashboard/insurance/remind-expiring', () => {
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
    mockGetMerchantForApiRequest.mockResolvedValue({
      merchantId: 'merch-1',
      staffAccess: {
        isOwner: true,
        isStaff: false,
        role: null,
        permissions: {},
      },
    });
    mockToUserAccess.mockReturnValue({ merchantId: 'merch-1', isOwner: true });
    mockHasPermission.mockReturnValue(true);
    mockSendExpiringAssuranceReminders.mockResolvedValue({
      candidates: 2,
      emailed: 2,
      pushed: 1,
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
      'http://localhost/api/dashboard/insurance/remind-expiring',
      { method: 'POST' }
    ) as unknown as NextRequest;
    const res = await POST(req);
    expect(res.status).toBe(401);
  });

  it('sends expiry reminders for the authenticated merchant storefront', async () => {
    const req = new Request(
      'http://localhost/api/dashboard/insurance/remind-expiring',
      { method: 'POST' }
    ) as unknown as NextRequest;

    const res = await POST(req);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.summary).toEqual({
      candidates: 2,
      emailed: 2,
      pushed: 1,
      failed: 0,
    });
    expect(mockSendExpiringAssuranceReminders).toHaveBeenCalledWith(
      expect.objectContaining({
        merchantId: 'merch-1',
        merchantName: 'Ogabassey',
        supportEmail: 'support@ogabassey.com',
      })
    );
  });

  it('returns 403 when staff caller lacks orders edit permission', async () => {
    mockHasPermission.mockReturnValueOnce(false);

    const req = new Request(
      'http://localhost/api/dashboard/insurance/remind-expiring',
      { method: 'POST' }
    ) as unknown as NextRequest;

    const res = await POST(req);
    expect(res.status).toBe(403);
    expect(mockHasPermission).toHaveBeenCalledWith(
      expect.any(Object),
      'orders',
      'edit'
    );
    expect(mockSendExpiringAssuranceReminders).not.toHaveBeenCalled();
  });
});
