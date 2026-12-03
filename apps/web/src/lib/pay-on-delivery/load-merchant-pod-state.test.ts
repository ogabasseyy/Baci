import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { loadMerchantPayOnDeliveryState } from './load-merchant-pod-state';

const MERCHANT_ID = '00000000-0000-4000-8000-000000000001';
const BRAND_ID = '00000000-0000-4000-8000-000000000010';
const RULE_ID = '00000000-0000-4000-8000-000000000020';

function createMockSupabase(options?: {
  brandRow?: { id: string; name: string; is_active: boolean | null };
  brandError?: Error | null;
}) {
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
                  location_mode: 'selected',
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
      if (table === 'merchants') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { country: 'NG' },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === 'pay_on_delivery_locations') {
        return {
          select: () => ({
            eq: () => ({
              order: async () => ({
                data: [
                  {
                    id: '00000000-0000-4000-8000-000000000030',
                    location_type: 'subdivision',
                    shipping_zone_id: null,
                    country_code: 'NG',
                    subdivision_code: 'NG-LA',
                  },
                ],
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === 'merchant_shipping_zones') {
        return {
          select: () => ({
            eq: () => ({
              order: async () => ({
                data: [
                  {
                    id: '00000000-0000-4000-8000-000000000040',
                    name: 'Lagos Express',
                    is_rest_of_world: false,
                    active: true,
                  },
                ],
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === 'merchant_shipping_zone_locations') {
        return {
          select: () => ({
            in: async () => ({
              data: [{ zone_id: '00000000-0000-4000-8000-000000000040' }],
              error: null,
            }),
          }),
        };
      }
      if (table === 'brands') {
        return {
          select: () => ({
            eq: () => ({
              in: async () => ({
                data: options?.brandError
                  ? null
                  : [
                      options?.brandRow ?? {
                        id: BRAND_ID,
                        name: 'Tecno',
                        is_active: true,
                      },
                    ],
                error: options?.brandError ?? null,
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
      locationMode: 'selected',
      settingsVersion: 3,
      activeAllowRuleCount: 1,
    });
    expect(state.merchantCountryCode).toBe('NG');
    expect(state.locations).toEqual([
      {
        id: '00000000-0000-4000-8000-000000000030',
        locationType: 'subdivision',
        shippingZoneId: null,
        countryCode: 'NG',
        subdivisionCode: 'NG-LA',
        label: 'Lagos',
        isActive: true,
      },
    ]);
    expect(state.shippingZones).toEqual([
      {
        id: '00000000-0000-4000-8000-000000000040',
        name: 'Lagos Express',
        isRestOfWorld: false,
        active: true,
        locationCount: 1,
      },
    ]);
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

  it('rejects when a target lookup query fails instead of marking targets deleted', async () => {
    await expect(
      loadMerchantPayOnDeliveryState(
        createMockSupabase({ brandError: new Error('brands lookup timeout') }),
        MERCHANT_ID
      )
    ).rejects.toThrow('brands lookup timeout');
  });

  it('treats nullable is_active=null targets as invalid', async () => {
    const state = await loadMerchantPayOnDeliveryState(
      createMockSupabase({
        brandRow: { id: BRAND_ID, name: 'Tecno', is_active: null },
      }),
      MERCHANT_ID
    );

    expect(state.rules[0]?.isTargetValid).toBe(false);
  });
});
