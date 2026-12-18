import { describe, expect, it } from 'vitest';
import type { PayOnDeliveryManagementState } from './management';
import {
  buildPodBrandToggleInput,
  findBrandAllowRule,
  formatAllProductsBanner,
  formatPodLiveSummary,
  getExceptionAndCustomRules,
  getPodCatalogMode,
  resolvePodUpsertInputForExistingTarget,
} from './summary';

const BASE_STATE: PayOnDeliveryManagementState = {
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
  rules: [
    {
      id: 'rule-tecno',
      targetType: 'brand',
      targetId: 'brand-tecno',
      targetLabel: 'Tecno',
      isTargetValid: true,
      effect: 'allow',
      minimumProductSubtotal: null,
      maximumProductSubtotal: null,
      active: true,
      rowVersion: 1,
      updatedAt: '2026-12-03T00:00:00Z',
    },
  ],
};

describe('pay-on-delivery summary helpers', () => {
  it('formats live summary with active locations and ignores inactive ones', () => {
    const summary = formatPodLiveSummary({
      ...BASE_STATE,
      settings: { ...BASE_STATE.settings, locationMode: 'selected' },
      locations: [
        {
          id: 'loc-1',
          locationType: 'subdivision',
          countryCode: 'NG',
          subdivisionCode: 'NG-LA',
          shippingZoneId: null,
          label: 'Lagos',
          isActive: true,
        },
        {
          id: 'loc-2',
          locationType: 'shipping_zone',
          countryCode: null,
          subdivisionCode: null,
          shippingZoneId: 'zone-1',
          label: 'Archived Zone',
          isActive: false,
        },
      ],
    });

    expect(summary.sentence).toBe('Active for Tecno · Lagos · No order limit');
    expect(getPodCatalogMode(BASE_STATE.rules)).toBe('selected');
  });

  it('reports rule-specific limits and flags invalid-only targets as needing eligible products', () => {
    const withRuleBounds = formatPodLiveSummary({
      ...BASE_STATE,
      rules: [{ ...BASE_STATE.rules[0], minimumProductSubtotal: '20000.00' }],
    });
    expect(withRuleBounds.limitsText).toBe('Rule-specific limits');

    const invalidOnly = formatPodLiveSummary({
      ...BASE_STATE,
      rules: [{ ...BASE_STATE.rules[0], isTargetValid: false }],
    });
    expect(invalidOnly.needsEligibleProducts).toBe(true);
  });

  it('reuses active deny brand rules, preserves custom bounds on toggle, and resolves existing targets on upsert', () => {
    const activeDeny = {
      ...BASE_STATE.rules[0],
      id: 'rule-deny',
      effect: 'deny' as const,
      rowVersion: 4,
    };
    expect(findBrandAllowRule([activeDeny], 'brand-tecno')?.id).toBe(
      'rule-deny'
    );

    const enablePlan = buildPodBrandToggleInput(
      { id: 'brand-tecno', label: 'Tecno', subtitle: null, isActive: true },
      activeDeny
    );
    expect(enablePlan).toEqual({
      action: 'upsert',
      input: expect.objectContaining({
        ruleId: 'rule-deny',
        effect: 'allow',
        active: true,
      }),
    });

    const withBounds = {
      ...BASE_STATE.rules[0],
      minimumProductSubtotal: '50000.00',
    };
    const pausePlan = buildPodBrandToggleInput(
      { id: 'brand-tecno', label: 'Tecno', subtitle: null, isActive: true },
      withBounds
    );
    expect(pausePlan).toEqual({
      action: 'upsert',
      input: expect.objectContaining({
        ruleId: 'rule-tecno',
        minimumProductSubtotal: '50000.00',
        active: false,
      }),
    });

    const resolved = resolvePodUpsertInputForExistingTarget(BASE_STATE.rules, {
      ruleId: null,
      expectedRowVersion: 0,
      targetType: 'brand',
      targetId: 'brand-tecno',
      effect: 'allow',
      minimumProductSubtotal: '30000.00',
      maximumProductSubtotal: null,
      active: true,
    });
    expect(resolved.ruleId).toBe('rule-tecno');
    expect(resolved.expectedRowVersion).toBe(1);

    const exclusion = {
      ...BASE_STATE.rules[0],
      id: 'rule-excl',
      targetType: 'product' as const,
      targetLabel: 'Phantom V Fold',
      effect: 'deny' as const,
    };
    expect(formatAllProductsBanner([exclusion])).toContain(
      'except Phantom V Fold'
    );
    expect(
      getExceptionAndCustomRules([BASE_STATE.rules[0], exclusion])
    ).toEqual([exclusion]);
  });
});
