import { describe, expect, it } from 'vitest';
import {
  buildAllowAllPayOnDeliveryRuleInput,
  payOnDeliveryManagement,
} from './management';

const VALID_UUID = '00000000-0000-4000-8000-000000000010';

describe('payOnDeliveryManagement', () => {
  it('validates settings patch and normalizes currency', () => {
    const parsed = payOnDeliveryManagement.settingsPatchSchema.safeParse({
      expectedSettingsVersion: 2,
      enabled: true,
      minimumProductSubtotal: '5000',
      maximumProductSubtotal: '500000.50',
      currency: ' ngn ',
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.currency).toBe('NGN');
    }
  });

  it('rejects deny rule upsert carrying subtotal bounds', () => {
    const parsed = payOnDeliveryManagement.ruleUpsertSchema.safeParse({
      expectedSettingsVersion: 1,
      targetType: 'brand',
      targetId: VALID_UUID,
      effect: 'deny',
      minimumProductSubtotal: null,
      maximumProductSubtotal: '50000',
      active: true,
    });
    expect(parsed.success).toBe(false);
  });

  it('accepts allow rule upsert for all products without targetId', () => {
    const parsed = payOnDeliveryManagement.ruleUpsertSchema.safeParse({
      expectedSettingsVersion: 1,
      targetType: 'all',
      targetId: null,
      effect: 'allow',
      minimumProductSubtotal: '10000',
      maximumProductSubtotal: '1000000',
      active: true,
    });
    expect(parsed.success).toBe(true);
  });

  it('validates selector queries with sensible defaults', () => {
    const parsed = payOnDeliveryManagement.selectorQuerySchema.safeParse({
      targetType: 'category',
      search: 'Phones',
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.limit).toBe(25);
    }
  });

  it('builds an insert for quick-allow when no all-products rule exists', () => {
    expect(
      buildAllowAllPayOnDeliveryRuleInput([
        { id: 'brand-rule', targetType: 'brand', active: true, rowVersion: 2 },
      ])
    ).toEqual({
      ruleId: null,
      expectedRowVersion: 0,
      targetType: 'all',
      targetId: null,
      effect: 'allow',
      minimumProductSubtotal: null,
      maximumProductSubtotal: null,
      active: true,
    });
  });

  it('reuses an active all-products rule (preferring active over inactive) for quick-allow', () => {
    expect(
      buildAllowAllPayOnDeliveryRuleInput([
        { id: 'inactive-all', targetType: 'all', active: false, rowVersion: 1 },
        { id: 'active-deny', targetType: 'all', active: true, rowVersion: 4 },
      ])
    ).toEqual({
      ruleId: 'active-deny',
      expectedRowVersion: 4,
      targetType: 'all',
      targetId: null,
      effect: 'allow',
      minimumProductSubtotal: null,
      maximumProductSubtotal: null,
      active: true,
    });

    expect(
      buildAllowAllPayOnDeliveryRuleInput([
        { id: 'inactive-all', targetType: 'all', active: false, rowVersion: 3 },
      ])
    ).toEqual({
      ruleId: 'inactive-all',
      expectedRowVersion: 3,
      targetType: 'all',
      targetId: null,
      effect: 'allow',
      minimumProductSubtotal: null,
      maximumProductSubtotal: null,
      active: true,
    });
  });
});
