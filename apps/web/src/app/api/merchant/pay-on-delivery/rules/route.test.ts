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

import { DELETE, POST } from './route';

const MERCHANT_ID = '00000000-0000-4000-8000-000000000001';
const BRAND_ID = '00000000-0000-4000-8000-000000000010';
const RULE_ID = '00000000-0000-4000-8000-000000000020';

describe('/api/merchant/pay-on-delivery/rules', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.checkCsrfProtection.mockResolvedValue({ valid: true });
    mocks.resolveFeatureSettingsAccess.mockResolvedValue({
      access: { merchantId: MERCHANT_ID },
      error: null,
    });
    mocks.loadMerchantPayOnDeliveryState.mockResolvedValue({
      settings: {
        masterEnabled: true,
        minimumProductSubtotal: null,
        maximumProductSubtotal: null,
        currency: 'NGN',
        settingsVersion: 2,
        activeAllowRuleCount: 1,
      },
      rules: [],
    });
  });

  it('creates a brand allow rule and revalidates merchant caches', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValue({ data: { ruleId: RULE_ID }, error: null });
    mocks.authenticateApiRequest.mockResolvedValue({
      error: null,
      user: { id: 'user-1' },
      supabase: { rpc },
    });

    const res = await POST(
      new NextRequest('http://localhost/api/merchant/pay-on-delivery/rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expectedSettingsVersion: 1,
          targetType: 'brand',
          targetId: BRAND_ID,
          effect: 'allow',
          maximumProductSubtotal: '1000000',
          active: true,
        }),
      })
    );

    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith(
      'upsert_pay_on_delivery_rule_v1',
      expect.objectContaining({
        p_merchant_id: MERCHANT_ID,
        p_target_type: 'brand',
        p_target_id: BRAND_ID,
        p_effect: 'allow',
        p_maximum_product_subtotal: 1000000,
      })
    );
    expect(mocks.revalidateFeatures).toHaveBeenCalledWith(MERCHANT_ID);
  });

  it('rejects malformed deny rules with subtotal bounds before hitting DB', async () => {
    const rpc = vi.fn();
    mocks.authenticateApiRequest.mockResolvedValue({
      error: null,
      user: { id: 'user-1' },
      supabase: { rpc },
    });

    const res = await POST(
      new NextRequest('http://localhost/api/merchant/pay-on-delivery/rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expectedSettingsVersion: 1,
          targetType: 'brand',
          targetId: BRAND_ID,
          effect: 'deny',
          minimumProductSubtotal: '5000',
          active: true,
        }),
      })
    );

    expect(res.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('deletes a rule using optimistic concurrency versions', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValue({ data: { deleted: true }, error: null });
    mocks.authenticateApiRequest.mockResolvedValue({
      error: null,
      user: { id: 'user-1' },
      supabase: { rpc },
    });

    const res = await DELETE(
      new NextRequest('http://localhost/api/merchant/pay-on-delivery/rules', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ruleId: RULE_ID,
          expectedSettingsVersion: 2,
          expectedRowVersion: 1,
        }),
      })
    );

    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('delete_pay_on_delivery_rule_v1', {
      p_merchant_id: MERCHANT_ID,
      p_rule_id: RULE_ID,
      p_expected_settings_version: 2,
      p_expected_row_version: 1,
    });
  });
});
