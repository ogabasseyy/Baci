import { describe, expect, it } from 'vitest';
import {
  createPayOnDeliveryRuleEditorDraft,
  parsePayOnDeliveryAmountInput,
  validatePayOnDeliveryRuleEditorSubmit,
  validatePayOnDeliverySubtotalBoundsInput,
} from './form-validation';
import type { PayOnDeliveryRule } from './policy';

const EXISTING_RULE: PayOnDeliveryRule = {
  id: '00000000-0000-4000-8000-000000000010',
  targetType: 'brand',
  targetId: '00000000-0000-4000-8000-000000000020',
  targetLabel: 'Tecno',
  isTargetValid: true,
  effect: 'allow',
  minimumProductSubtotal: '15000.00',
  maximumProductSubtotal: '500000.00',
  active: false,
  rowVersion: 3,
  updatedAt: '2026-12-02T00:00:00Z',
};

describe('pay-on-delivery form validation helpers', () => {
  it('parses non-negative amounts to two decimal places and rejects invalid values', () => {
    expect(parsePayOnDeliveryAmountInput('')).toBeNull();
    expect(parsePayOnDeliveryAmountInput('   ')).toBeNull();
    expect(parsePayOnDeliveryAmountInput('0')).toBe('0.00');
    expect(parsePayOnDeliveryAmountInput(' 15000.5 ')).toBe('15000.50');
    expect(parsePayOnDeliveryAmountInput('-1')).toBeNull();
    expect(parsePayOnDeliveryAmountInput('NaN')).toBeNull();
    expect(parsePayOnDeliveryAmountInput('Infinity')).toBeNull();
    expect(parsePayOnDeliveryAmountInput('abc')).toBeNull();
  });

  it('validates subtotal bounds and rejects negative, non-numeric, or inverted ranges', () => {
    expect(validatePayOnDeliverySubtotalBoundsInput('', '')).toEqual({
      ok: true,
      minimumProductSubtotal: null,
      maximumProductSubtotal: null,
    });
    expect(validatePayOnDeliverySubtotalBoundsInput('1000', '5000')).toEqual({
      ok: true,
      minimumProductSubtotal: '1000.00',
      maximumProductSubtotal: '5000.00',
    });
    expect(validatePayOnDeliverySubtotalBoundsInput('-5', '5000')).toEqual({
      ok: false,
      code: 'INVALID_MINIMUM',
      message: 'Minimum subtotal must be a non-negative amount.',
    });
    expect(validatePayOnDeliverySubtotalBoundsInput('100', 'bad')).toEqual({
      ok: false,
      code: 'INVALID_MAXIMUM',
      message: 'Maximum subtotal must be a non-negative amount.',
    });
    expect(validatePayOnDeliverySubtotalBoundsInput('5000', '1000')).toEqual({
      ok: false,
      code: 'MAXIMUM_BELOW_MINIMUM',
      message: 'Maximum subtotal must be greater than or equal to minimum.',
    });
  });

  it('builds initial rule-editor draft state for new and existing rules', () => {
    expect(createPayOnDeliveryRuleEditorDraft(null)).toEqual({
      effect: 'allow',
      targetType: 'brand',
      targetId: null,
      selectedLabel: '',
      minSubtotal: '',
      maxSubtotal: '',
    });

    expect(createPayOnDeliveryRuleEditorDraft(EXISTING_RULE)).toEqual({
      effect: 'allow',
      targetType: 'brand',
      targetId: EXISTING_RULE.targetId,
      selectedLabel: 'Tecno',
      minSubtotal: '15000.00',
      maxSubtotal: '500000.00',
    });
  });

  it('validates target requirement, clears bounds for deny rules, and strips targetId for all-products rules', () => {
    expect(
      validatePayOnDeliveryRuleEditorSubmit({
        editingRule: null,
        targetType: 'brand',
        targetId: null,
        effect: 'allow',
        minSubtotal: '',
        maxSubtotal: '',
      })
    ).toEqual({
      ok: false,
      code: 'MISSING_TARGET',
      targetType: 'brand',
      message: 'Select a brand before saving.',
    });

    expect(
      validatePayOnDeliveryRuleEditorSubmit({
        editingRule: null,
        targetType: 'all',
        targetId: 'should-be-stripped',
        effect: 'allow',
        minSubtotal: '500',
        maxSubtotal: '1000',
      })
    ).toEqual({
      ok: true,
      input: {
        ruleId: null,
        expectedRowVersion: 0,
        targetType: 'all',
        targetId: null,
        effect: 'allow',
        minimumProductSubtotal: '500.00',
        maximumProductSubtotal: '1000.00',
        active: true,
      },
    });

    // Deny rules ignore leftover subtotal text and preserve existing rule metadata
    expect(
      validatePayOnDeliveryRuleEditorSubmit({
        editingRule: EXISTING_RULE,
        targetType: 'brand',
        targetId: EXISTING_RULE.targetId,
        effect: 'deny',
        minSubtotal: 'invalid-ignored-for-deny',
        maxSubtotal: '100',
      })
    ).toEqual({
      ok: true,
      input: {
        ruleId: EXISTING_RULE.id,
        expectedRowVersion: 3,
        targetType: 'brand',
        targetId: EXISTING_RULE.targetId,
        effect: 'deny',
        minimumProductSubtotal: null,
        maximumProductSubtotal: null,
        active: false,
      },
    });
  });
});
