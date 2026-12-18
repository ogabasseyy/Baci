import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  authenticateApiRequest: vi.fn(),
  checkCsrfProtection: vi.fn(),
  resolveFeatureSettingsAccess: vi.fn(),
  loadMerchantPayOnDeliveryState: vi.fn(),
  revalidateFeatures: vi.fn(),
  revalidateMerchant: vi.fn(),
}));

vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: mocks.authenticateApiRequest,
}));
vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: mocks.checkCsrfProtection,
}));
vi.mock('@/app/api/merchant/features/resolve-feature-settings-access', () => ({
  resolveFeatureSettingsAccess: mocks.resolveFeatureSettingsAccess,
}));
vi.mock('@/lib/pay-on-delivery/load-merchant-pod-state', () => ({
  loadMerchantPayOnDeliveryState: mocks.loadMerchantPayOnDeliveryState,
}));
vi.mock('@/lib/cache-revalidation', () => ({
  revalidateFeatures: mocks.revalidateFeatures,
  revalidateMerchant: mocks.revalidateMerchant,
}));

import { GET, PATCH } from './route';

const MERCHANT_ID = '00000000-0000-4000-8000-000000000001';
const SAMPLE_STATE = {
  settings: {
    masterEnabled: true,
    minimumProductSubtotal: '10000.00',
    maximumProductSubtotal: '1000000.00',
    currency: 'NGN',
    settingsVersion: 2,
    activeAllowRuleCount: 1,
  },
  rules: [],
};

describe('/api/merchant/pay-on-delivery/settings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.checkCsrfProtection.mockResolvedValue({ valid: true });
    mocks.resolveFeatureSettingsAccess.mockResolvedValue({
      access: { merchantId: MERCHANT_ID },
      error: null,
    });
    mocks.loadMerchantPayOnDeliveryState.mockResolvedValue(SAMPLE_STATE);
  });

  it('rejects unauthenticated GET requests', async () => {
    mocks.authenticateApiRequest.mockResolvedValue({
      error: 'Unauthorized',
      user: null,
      supabase: null,
    });
    const res = await GET(
      new NextRequest('http://localhost/api/merchant/pay-on-delivery/settings')
    );
    expect(res.status).toBe(401);
  });

  it('returns merchant POD state with private no-store header', async () => {
    mocks.authenticateApiRequest.mockResolvedValue({
      error: null,
      user: { id: 'user-1' },
      supabase: { rpc: vi.fn() },
    });
    const res = await GET(
      new NextRequest('http://localhost/api/merchant/pay-on-delivery/settings')
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await res.json()).toEqual(SAMPLE_STATE);
  });

  it('returns 409 with fresh state on optimistic-concurrency version conflict', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: null,
      error: { code: '40001', message: 'pod_settings_version_conflict' },
    });
    mocks.authenticateApiRequest.mockResolvedValue({
      error: null,
      user: { id: 'user-1' },
      supabase: { rpc },
    });

    const req = new NextRequest(
      'http://localhost/api/merchant/pay-on-delivery/settings',
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expectedSettingsVersion: 1,
          enabled: true,
          minimumProductSubtotal: '10000',
          maximumProductSubtotal: '1000000',
          currency: 'NGN',
        }),
      }
    );
    const res = await PATCH(req);
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.code).toBe('POD_VERSION_CONFLICT');
    expect(json.state).toEqual(SAMPLE_STATE);
  });
});
