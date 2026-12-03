import type { PayOnDeliveryManagementState } from '@baci/shared/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deletePodRule,
  fetchPodManagementState,
  PodApiConflictError,
  savePodSettings,
  searchPodTargets,
  upsertPodRule,
} from './pod-api';

const mockFetchWithCsrf = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api-client', () => ({
  fetchWithCsrf: (...args: unknown[]) => mockFetchWithCsrf(...args),
}));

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
  rules: [],
  locations: [],
  shippingZones: [],
  merchantCountryCode: 'NG',
};

describe('pod-api client', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('fetches management state and searches targets with encoded query params', async () => {
    vi.mocked(globalThis.fetch)
      .mockResolvedValueOnce(Response.json(SAMPLE_STATE))
      .mockResolvedValueOnce(
        Response.json({
          items: [{ id: 'b1', label: 'Tecno', subtitle: null, isActive: true }],
        })
      );

    await expect(fetchPodManagementState('merchant-1')).resolves.toEqual(
      SAMPLE_STATE
    );
    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/merchant/pay-on-delivery/settings?merchantId=merchant-1',
      { cache: 'no-store' }
    );

    const items = await searchPodTargets({
      merchantId: 'merchant-1',
      targetType: 'brand',
      search: 'Tec',
    });
    expect(items).toHaveLength(1);
    expect(globalThis.fetch).toHaveBeenLastCalledWith(
      '/api/merchant/pay-on-delivery/selectors?targetType=brand&search=Tec&limit=25&merchantId=merchant-1',
      { cache: 'no-store' }
    );
  });

  it('uses PATCH/POST/DELETE via fetchWithCsrf and throws PodApiConflictError on 409', async () => {
    mockFetchWithCsrf
      .mockResolvedValueOnce(Response.json(SAMPLE_STATE))
      .mockResolvedValueOnce(Response.json(SAMPLE_STATE))
      .mockResolvedValueOnce(Response.json(SAMPLE_STATE))
      .mockResolvedValueOnce(
        Response.json(
          { error: 'Version mismatch', state: SAMPLE_STATE },
          { status: 409 }
        )
      );

    await savePodSettings({
      expectedSettingsVersion: 1,
      enabled: true,
      minimumProductSubtotal: null,
      maximumProductSubtotal: null,
    });
    expect(mockFetchWithCsrf).toHaveBeenNthCalledWith(
      1,
      '/api/merchant/pay-on-delivery/settings',
      expect.objectContaining({ method: 'PATCH' })
    );

    await upsertPodRule({
      expectedSettingsVersion: 1,
      ruleId: null,
      expectedRowVersion: 0,
      targetType: 'all',
      targetId: null,
      effect: 'allow',
      minimumProductSubtotal: null,
      maximumProductSubtotal: null,
      active: true,
    });
    expect(mockFetchWithCsrf).toHaveBeenNthCalledWith(
      2,
      '/api/merchant/pay-on-delivery/rules',
      expect.objectContaining({ method: 'POST' })
    );

    await upsertPodRule({
      expectedSettingsVersion: 1,
      ruleId: 'rule-1',
      expectedRowVersion: 1,
      targetType: 'all',
      targetId: null,
      effect: 'allow',
      minimumProductSubtotal: null,
      maximumProductSubtotal: null,
      active: false,
    });
    expect(mockFetchWithCsrf).toHaveBeenNthCalledWith(
      3,
      '/api/merchant/pay-on-delivery/rules',
      expect.objectContaining({ method: 'PATCH' })
    );

    await expect(
      deletePodRule({
        ruleId: 'rule-1',
        expectedSettingsVersion: 1,
        expectedRowVersion: 1,
      })
    ).rejects.toThrow(PodApiConflictError);
  });
});
