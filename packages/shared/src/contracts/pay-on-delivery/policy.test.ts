import { describe, expect, it } from 'vitest';
import { payOnDeliveryPolicy } from './policy';

const VALID_UUID = '00000000-0000-4000-8000-000000000001';

describe('payOnDeliveryPolicy', () => {
  it('provides copy for every Phase 1 reason code', () => {
    for (const code of payOnDeliveryPolicy.reasonCodes) {
      expect(payOnDeliveryPolicy.reasonCopy[code]).toBeTruthy();
    }
  });

  it('validates settings and rejects inverted bounds', () => {
    expect(
      payOnDeliveryPolicy.settingsSchema.safeParse({
        masterEnabled: true,
        minimumProductSubtotal: '10000.00',
        maximumProductSubtotal: '1000000',
        currency: 'NGN',
        settingsVersion: 1,
        activeAllowRuleCount: 2,
      }).success
    ).toBe(true);

    expect(
      payOnDeliveryPolicy.settingsSchema.safeParse({
        masterEnabled: true,
        minimumProductSubtotal: '500000',
        maximumProductSubtotal: '100000',
        currency: 'NGN',
        settingsVersion: 1,
        activeAllowRuleCount: 1,
      }).success
    ).toBe(false);
  });

  it('enforces rule target and deny-bound invariants', () => {
    expect(
      payOnDeliveryPolicy.ruleSchema.safeParse({
        id: VALID_UUID,
        targetType: 'brand',
        targetId: VALID_UUID,
        targetLabel: 'Tecno',
        isTargetValid: true,
        effect: 'allow',
        minimumProductSubtotal: '5000',
        maximumProductSubtotal: '1000000',
        active: true,
        rowVersion: 1,
        updatedAt: '2026-12-01T10:00:00Z',
      }).success
    ).toBe(true);

    // Deny rule with bounds must fail
    expect(
      payOnDeliveryPolicy.ruleSchema.safeParse({
        id: VALID_UUID,
        targetType: 'product',
        targetId: VALID_UUID,
        targetLabel: 'iPhone 16 Pro Max',
        isTargetValid: true,
        effect: 'deny',
        minimumProductSubtotal: '1000',
        maximumProductSubtotal: null,
        active: true,
        rowVersion: 1,
        updatedAt: '2026-12-01T10:00:00Z',
      }).success
    ).toBe(false);

    // All-products rule with targetId must fail
    expect(
      payOnDeliveryPolicy.ruleSchema.safeParse({
        id: VALID_UUID,
        targetType: 'all',
        targetId: VALID_UUID,
        targetLabel: null,
        isTargetValid: true,
        effect: 'allow',
        minimumProductSubtotal: null,
        maximumProductSubtotal: null,
        active: true,
        rowVersion: 1,
        updatedAt: '2026-12-01T10:00:00Z',
      }).success
    ).toBe(false);

    // Active specific target without targetId must fail
    expect(
      payOnDeliveryPolicy.ruleSchema.safeParse({
        id: VALID_UUID,
        targetType: 'category',
        targetId: null,
        targetLabel: 'Archived Category',
        isTargetValid: false,
        effect: 'allow',
        minimumProductSubtotal: null,
        maximumProductSubtotal: null,
        active: true,
        rowVersion: 1,
        updatedAt: '2026-12-01T10:00:00Z',
      }).success
    ).toBe(false);
  });

  it('validates eligibility result with per-item map and podGroupSummary', () => {
    const parsed = payOnDeliveryPolicy.eligibilityResultSchema.safeParse({
      eligible: false,
      reasonCode: 'POD_CART_ITEM_INELIGIBLE',
      ineligibleProductIds: [VALID_UUID],
      itemEligibility: {
        [VALID_UUID]: false,
        '00000000-0000-4000-8000-000000000002': true,
      },
      podGroupSummary: {
        eligible: true,
        reasonCode: null,
        subtotal: '320000.00',
        minimumProductSubtotal: null,
        maximumProductSubtotal: '1000000.00',
        currency: 'NGN',
      },
    });
    expect(parsed.success).toBe(true);
  });
});
