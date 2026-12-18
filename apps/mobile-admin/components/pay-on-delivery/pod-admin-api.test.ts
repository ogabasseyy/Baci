import { describe, expect, it, vi } from 'vitest';

const apiClientMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api-client', () => ({
  apiClient: apiClientMock,
}));

import {
  deleteMobilePodRule,
  fetchMobilePodState,
  saveMobilePodSettings,
  searchMobilePodTargets,
  upsertMobilePodRule,
} from '@/components/pay-on-delivery/pod-admin-api';

const MERCHANT_ID = '00000000-0000-4000-8000-000000000001';
const RULE_ID = '00000000-0000-4000-8000-000000000020';

describe('mobile-admin pod-admin-api', () => {
  it('calls the merchant POD API endpoints with expected HTTP methods and payloads', async () => {
    apiClientMock.mockResolvedValue({ settings: {}, rules: [], items: [] });

    await fetchMobilePodState(MERCHANT_ID);
    expect(apiClientMock).toHaveBeenCalledWith(
      `/api/merchant/pay-on-delivery/settings?merchantId=${MERCHANT_ID}`
    );

    await saveMobilePodSettings({
      merchantId: MERCHANT_ID,
      expectedSettingsVersion: 1,
      enabled: true,
      minimumProductSubtotal: '10000.00',
      maximumProductSubtotal: null,
      currency: 'NGN',
    });
    expect(apiClientMock).toHaveBeenCalledWith(
      '/api/merchant/pay-on-delivery/settings',
      expect.objectContaining({ method: 'PATCH' })
    );

    await upsertMobilePodRule({
      merchantId: MERCHANT_ID,
      expectedSettingsVersion: 2,
      ruleId: null,
      expectedRowVersion: 0,
      targetType: 'all',
      targetId: null,
      effect: 'allow',
      minimumProductSubtotal: null,
      maximumProductSubtotal: null,
      active: true,
    });
    expect(apiClientMock).toHaveBeenCalledWith(
      '/api/merchant/pay-on-delivery/rules',
      expect.objectContaining({ method: 'POST' })
    );

    await deleteMobilePodRule({
      merchantId: MERCHANT_ID,
      ruleId: RULE_ID,
      expectedSettingsVersion: 3,
      expectedRowVersion: 1,
    });
    expect(apiClientMock).toHaveBeenCalledWith(
      '/api/merchant/pay-on-delivery/rules',
      expect.objectContaining({ method: 'DELETE' })
    );

    await searchMobilePodTargets({
      merchantId: MERCHANT_ID,
      targetType: 'brand',
      search: 'Tecno',
    });
    expect(apiClientMock).toHaveBeenCalledWith(
      expect.stringContaining('targetType=brand')
    );
  });
});
