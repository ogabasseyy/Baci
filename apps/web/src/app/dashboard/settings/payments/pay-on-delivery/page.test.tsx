import type { PayOnDeliveryManagementState } from '@baci/shared/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
  cookies: vi.fn(async () => ({})),
  getMerchantForUser: vi.fn(),
  createClient: vi.fn(),
  resolveFeatureSettingsAccess: vi.fn(),
  loadMerchantPayOnDeliveryState: vi.fn(),
  loggerWarn: vi.fn(),
  loggerError: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  redirect: mocks.redirect,
}));

vi.mock('next/headers', () => ({
  cookies: mocks.cookies,
}));

vi.mock('@/lib/merchant-server', () => ({
  getMerchantForUser: mocks.getMerchantForUser,
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: mocks.createClient,
}));

vi.mock('@/app/api/merchant/features/resolve-feature-settings-access', () => ({
  resolveFeatureSettingsAccess: mocks.resolveFeatureSettingsAccess,
}));

vi.mock('@/lib/pay-on-delivery/load-merchant-pod-state', () => ({
  loadMerchantPayOnDeliveryState: mocks.loadMerchantPayOnDeliveryState,
}));

vi.mock('@/lib/logger', () => ({
  logger: {
    warn: mocks.loggerWarn,
    error: mocks.loggerError,
  },
}));

vi.mock('./pay-on-delivery-client', () => ({
  PayOnDeliverySettingsClient: () => null,
}));

import PayOnDeliverySettingsPage from './page';

const SAMPLE_STATE: PayOnDeliveryManagementState = {
  settings: {
    masterEnabled: true,
    currency: 'NGN',
    locationMode: 'all',
    minimumProductSubtotal: null,
    maximumProductSubtotal: null,
    settingsVersion: 2,
    activeAllowRuleCount: 1,
  },
  locations: [],
  shippingZones: [],
  merchantCountryCode: 'NG',
  rules: [],
};

function createSupabaseBrandMock(result: {
  data: Array<{ id: string; name: string; is_active: boolean }> | null;
  error: { message: string } | null;
}) {
  const limit = vi.fn().mockResolvedValue(result);
  const order = vi.fn().mockReturnValue({ limit });
  const eqActive = vi.fn().mockReturnValue({ order });
  const eqMerchant = vi.fn().mockReturnValue({ eq: eqActive });
  const select = vi.fn().mockReturnValue({ eq: eqMerchant });
  return { from: vi.fn().mockReturnValue({ select }) };
}

describe('PayOnDeliverySettingsPage (Server Component)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getMerchantForUser.mockResolvedValue({
      user: { id: 'user-1' },
      merchant: { id: 'merchant-1' },
      merchantLookupStatus: 'found',
    });
    mocks.resolveFeatureSettingsAccess.mockResolvedValue({
      access: { merchantId: 'merchant-1' },
      error: null,
    });
    mocks.loadMerchantPayOnDeliveryState.mockResolvedValue(SAMPLE_STATE);
    mocks.createClient.mockReturnValue(
      createSupabaseBrandMock({
        data: [{ id: 'Brand-Tecno', name: 'Tecno', is_active: true }],
        error: null,
      })
    );
  });

  it('redirects unauthenticated requests to login', async () => {
    mocks.getMerchantForUser.mockResolvedValueOnce({
      user: null,
      merchant: null,
      merchantLookupStatus: 'unauthenticated',
    });

    await expect(PayOnDeliverySettingsPage()).rejects.toThrow(
      'NEXT_REDIRECT:/login?redirect=%2Fdashboard%2Fsettings%2Fpayments%2Fpay-on-delivery'
    );
    expect(mocks.loadMerchantPayOnDeliveryState).not.toHaveBeenCalled();
  });

  it('returns null for authenticated no-merchant or lookup-error states so DashboardAuthGuard handles them', async () => {
    mocks.getMerchantForUser.mockResolvedValueOnce({
      user: { id: 'user-1' },
      merchant: null,
      merchantLookupStatus: 'not_found',
    });

    await expect(PayOnDeliverySettingsPage()).resolves.toBeNull();
    expect(mocks.redirect).not.toHaveBeenCalled();
    expect(mocks.loadMerchantPayOnDeliveryState).not.toHaveBeenCalled();

    mocks.getMerchantForUser.mockResolvedValueOnce({
      user: null,
      merchant: null,
      merchantLookupStatus: 'error',
    });

    await expect(PayOnDeliverySettingsPage()).resolves.toBeNull();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it('passes access-denied error state when feature settings access fails', async () => {
    mocks.resolveFeatureSettingsAccess.mockResolvedValueOnce({
      access: null,
      error: { message: 'Forbidden', status: 403 },
    });

    const element = await PayOnDeliverySettingsPage();
    expect(element?.props).toEqual({
      merchantId: 'merchant-1',
      initialState: null,
      initialError: 'Forbidden',
    });
    expect(mocks.loadMerchantPayOnDeliveryState).not.toHaveBeenCalled();
  });

  it('preloads settings and active brands in parallel on the server', async () => {
    const element = await PayOnDeliverySettingsPage();

    expect(element?.props).toEqual({
      merchantId: 'merchant-1',
      initialState: SAMPLE_STATE,
      initialBrands: [
        {
          id: 'brand-tecno',
          label: 'Tecno',
          subtitle: 'Entire brand',
          isActive: true,
        },
      ],
      initialError: null,
    });
  });

  it('leaves initialBrands undefined when brand preload query fails so the client can retry', async () => {
    mocks.createClient.mockReturnValueOnce(
      createSupabaseBrandMock({
        data: null,
        error: { message: 'brands query failed' },
      })
    );

    const element = await PayOnDeliverySettingsPage();

    expect(element?.props).toEqual({
      merchantId: 'merchant-1',
      initialState: SAMPLE_STATE,
      initialBrands: undefined,
      initialError: null,
    });
    expect(mocks.loggerWarn).toHaveBeenCalled();
  });

  it('returns an initialError when server state preload throws', async () => {
    mocks.loadMerchantPayOnDeliveryState.mockRejectedValueOnce(
      new Error('DB down')
    );

    const element = await PayOnDeliverySettingsPage();

    expect(element?.props).toEqual({
      merchantId: 'merchant-1',
      initialState: null,
      initialBrands: undefined,
      initialError: 'Unable to load Pay on Delivery settings.',
    });
    expect(mocks.loggerError).toHaveBeenCalled();
  });
});
