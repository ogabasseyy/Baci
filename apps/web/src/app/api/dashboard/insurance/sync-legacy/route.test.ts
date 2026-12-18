// @vitest-environment node

import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockAuthenticateApiRequest = vi.fn();
const mockGetMerchantForApiRequest = vi.fn();
const mockToUserAccess = vi.fn();
const mockHasPermission = vi.fn();
const mockCheckCsrfProtection = vi.fn();
const mockSyncLegacyMyCoverPolicies = vi.fn();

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

const { MockLegacySyncUnauthorizedError } = vi.hoisted(() => {
  class MockLegacySyncUnauthorizedError extends Error {
    constructor(
      message = 'Forbidden: merchant is not authorized for MyCover legacy policy imports'
    ) {
      super(message);
      this.name = 'LegacySyncUnauthorizedError';
    }
  }
  return { MockLegacySyncUnauthorizedError };
});

vi.mock('@/services/insurance-legacy-sync', () => ({
  LegacySyncUnauthorizedError: MockLegacySyncUnauthorizedError,
  syncLegacyMyCoverPolicies: (...args: unknown[]) =>
    mockSyncLegacyMyCoverPolicies(...args),
}));

import { POST } from './route';

describe('POST /api/dashboard/insurance/sync-legacy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthenticateApiRequest.mockResolvedValue({
      user: { id: 'user-1' },
      supabase: { from: vi.fn() },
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
    mockSyncLegacyMyCoverPolicies.mockResolvedValue({
      fetched: 25,
      imported: 10,
      updated: 15,
      matchedCustomers: 8,
      unmatched: 2,
      totalAvailable: 25,
      truncated: false,
    });
  });

  it('rejects unauthenticated callers', async () => {
    mockAuthenticateApiRequest.mockResolvedValue({
      user: null,
      supabase: null,
      error: 'Unauthorized',
    });

    const req = new Request(
      'http://localhost/api/dashboard/insurance/sync-legacy',
      { method: 'POST' }
    ) as unknown as NextRequest;

    const res = await POST(req);
    expect(res.status).toBe(401);
  });

  it('syncs active MyCover policies for resolved merchant', async () => {
    const req = new Request(
      'http://localhost/api/dashboard/insurance/sync-legacy',
      { method: 'POST' }
    ) as unknown as NextRequest;

    const res = await POST(req);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.summary.fetched).toBe(25);
    expect(mockSyncLegacyMyCoverPolicies).toHaveBeenCalledWith(
      expect.any(Object),
      'merch-1'
    );
  });

  it('returns 403 when merchant is not authorized for legacy sync', async () => {
    mockSyncLegacyMyCoverPolicies.mockRejectedValueOnce(
      new MockLegacySyncUnauthorizedError()
    );

    const req = new Request(
      'http://localhost/api/dashboard/insurance/sync-legacy',
      { method: 'POST' }
    ) as unknown as NextRequest;

    const res = await POST(req);
    expect(res.status).toBe(403);
  });

  it('returns 403 when staff caller lacks orders edit permission', async () => {
    mockHasPermission.mockReturnValueOnce(false);

    const req = new Request(
      'http://localhost/api/dashboard/insurance/sync-legacy',
      { method: 'POST' }
    ) as unknown as NextRequest;

    const res = await POST(req);
    expect(res.status).toBe(403);
    expect(mockHasPermission).toHaveBeenCalledWith(
      expect.any(Object),
      'orders',
      'edit'
    );
    expect(mockSyncLegacyMyCoverPolicies).not.toHaveBeenCalled();
  });
});
