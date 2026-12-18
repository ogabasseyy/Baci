import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';

const mockAuth = vi.fn();
const mockGetMerchant = vi.fn();
const mockHasPermission = vi.fn();
const mockGetSnapshot = vi.fn();

vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: (...args: unknown[]) => mockAuth(...args),
}));

vi.mock('@/lib/get-merchant-for-api-request', () => ({
  getMerchantForApiRequest: (...args: unknown[]) => mockGetMerchant(...args),
  toUserAccess: vi.fn((ctx: unknown) => ctx),
}));

vi.mock('@/lib/api-permissions', () => ({
  hasPermission: (...args: unknown[]) => mockHasPermission(...args),
}));

vi.mock('@/lib/insurance/config', () => ({
  isMyCoverTestMode: () => false,
}));

vi.mock('@/services/assurance-lifecycle-query', () => ({
  getMerchantAssuranceLifecycleSnapshot: (...args: unknown[]) =>
    mockGetSnapshot(...args),
}));

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

describe('GET /api/dashboard/insurance/lifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuth.mockResolvedValue({
      user: { id: 'user-1' },
      supabase: { from: vi.fn() },
    });
    mockGetMerchant.mockResolvedValue({ merchantId: 'merch-1' });
    mockHasPermission.mockReturnValue(true);
    mockGetSnapshot.mockResolvedValue({
      kpis: { needsActivation: 2 },
      rows: [],
    });
  });

  it('rejects unauthenticated callers with 401', async () => {
    mockAuth.mockResolvedValue({ error: 'Unauthorized', user: null });
    const res = await GET(
      new NextRequest('https://usebaci.com/api/dashboard/insurance/lifecycle')
    );
    expect(res.status).toBe(401);
  });

  it('rejects staff lacking orders:view permission with 403', async () => {
    mockHasPermission.mockReturnValue(false);
    const res = await GET(
      new NextRequest('https://usebaci.com/api/dashboard/insurance/lifecycle')
    );
    expect(res.status).toBe(403);
    expect(mockHasPermission).toHaveBeenCalledWith(
      expect.anything(),
      'orders',
      'view'
    );
  });

  it('returns lifecycle snapshot and isTestMode for authorized staff', async () => {
    const res = await GET(
      new NextRequest('https://usebaci.com/api/dashboard/insurance/lifecycle')
    );
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toEqual({
      success: true,
      isTestMode: false,
      kpis: { needsActivation: 2 },
      rows: [],
    });
  });
});
