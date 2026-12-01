import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { loadMerchantPayOnDeliveryState } from './load-merchant-pod-state';

const MERCHANT_ID = '00000000-0000-4000-8000-000000000001';
const BRAND_ID = '00000000-0000-4000-8000-000000000010';
const RULE_ID = '00000000-0000-4000-8000-000000000020';

function createMockSupabase() {
  return {
    from: vi.fn((table: string) => {
      if (table === 'pay_on_delivery_settings') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  merchant_id: MERCHANT_ID,
                  minimum_product_subtotal: 10000,
                  maximum_product_subtotal: 1000000,
                  currency: 'NGN',
                  settings_version: 3,
                },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === 'merchant_feature_settings') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { pay_on_delivery_enabled: true },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === 'pay_on_delivery_rules') {
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                order: async () => ({
                  data: [
                    {
                      id: RULE_ID,
                      target_type: 'brand',
                      product_id: null,
                      brand_id: BRAND_ID,
                      category_id: null,
                      target_label_snapshot: 'Old Tecno Name',
                      effect: 'allow',
                      minimum_product_subtotal: null,
                      maximum_product_subtotal: 500000,
                      active: true,
                      row_version: 2,
                      updated_at: '2026-12-01T10:00:00Z',
                    },
                  ],
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      if (table === 'brands') {
        return {
          select: () => ({
            eq: () => ({
              in: async () => ({
                data: [{ id: BRAND_ID, name: 'Tecno', is_active: true }],
                error: null,
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    }),
  } as unknown as SupabaseClient;
}

describe('loadMerchantPayOnDeliveryState', () => {
  it('hydrates merchant settings, live rule labels, and activeAllowRuleCount', async () => {
    const state = await loadMerchantPayOnDeliveryState(
      createMockSupabase(),
      MERCHANT_ID
    );

    expect(state.settings).toEqual({
      masterEnabled: true,
      minimumProductSubtotal: '10000.00',
      maximumProductSubtotal: '1000000.00',
      currency: 'NGN',
      settingsVersion: 3,
      activeAllowRuleCount: 1,
    });
    expect(state.rules).toHaveLength(1);
    expect(state.rules[0]).toMatchObject({
      id: RULE_ID,
      targetType: 'brand',
      targetId: BRAND_ID,
      targetLabel: 'Tecno',
      isTargetValid: true,
      maximumProductSubtotal: '500000.00',
    });
  });
});
