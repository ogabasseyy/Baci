import type { PayOnDeliveryManagementState } from '@baci/shared/contracts';
import { describe, expect, it } from 'vitest';
import { formatPodLiveSummary, getPodCatalogMode } from './pod-summary';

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

describe('pod-summary', () => {
  it('formats a plain-English summary for selected brands and locations', () => {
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
      ],
    });

    expect(summary.statusLabel).toBe('On');
    expect(summary.sentence).toBe('Active for Tecno · Lagos · No order limit');
    expect(getPodCatalogMode(BASE_STATE.rules)).toBe('selected');
  });

  it('flags when Pay on Delivery is turned on with zero eligible products', () => {
    const summary = formatPodLiveSummary({
      ...BASE_STATE,
      settings: { ...BASE_STATE.settings, activeAllowRuleCount: 0 },
      rules: [],
    });

    expect(summary.needsEligibleProducts).toBe(true);
    expect(summary.sentence).toMatch(/no products are eligible yet/i);
  });

  it('summarizes turned-off state clearly', () => {
    const summary = formatPodLiveSummary({
      ...BASE_STATE,
      settings: { ...BASE_STATE.settings, masterEnabled: false },
    });

    expect(summary.statusLabel).toBe('Off');
    expect(summary.sentence).toMatch(/turned off/i);
  });
});
