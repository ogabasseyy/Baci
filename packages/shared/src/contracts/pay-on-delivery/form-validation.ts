import type {
  PayOnDeliveryRule,
  PayOnDeliveryRuleEffect,
  PayOnDeliveryTargetType,
} from './policy';

export interface PayOnDeliveryRuleEditorSubmitInput {
  ruleId: string | null;
  expectedRowVersion: number;
  targetType: PayOnDeliveryTargetType;
  targetId: string | null;
  effect: PayOnDeliveryRuleEffect;
  minimumProductSubtotal: string | null;
  maximumProductSubtotal: string | null;
  active: boolean;
}

export interface PayOnDeliveryRuleEditorDraft {
  effect: PayOnDeliveryRuleEffect;
  targetType: PayOnDeliveryTargetType;
  targetId: string | null;
  selectedLabel: string;
  minSubtotal: string;
  maxSubtotal: string;
}

export type PayOnDeliverySubtotalValidationCode =
  | 'INVALID_MINIMUM'
  | 'INVALID_MAXIMUM'
  | 'MAXIMUM_BELOW_MINIMUM';

export type PayOnDeliverySubtotalValidationResult =
  | {
      ok: true;
      minimumProductSubtotal: string | null;
      maximumProductSubtotal: string | null;
    }
  | {
      ok: false;
      code: PayOnDeliverySubtotalValidationCode;
      message: string;
    };

export type PayOnDeliveryRuleEditorValidationCode =
  | 'MISSING_TARGET'
  | PayOnDeliverySubtotalValidationCode;

export type PayOnDeliveryRuleEditorValidationResult =
  | {
      ok: true;
      input: PayOnDeliveryRuleEditorSubmitInput;
    }
  | {
      ok: false;
      code: PayOnDeliveryRuleEditorValidationCode;
      targetType?: PayOnDeliveryTargetType;
      message: string;
    };

/**
 * Parses a merchant-entered non-negative monetary amount string into the
 * canonical two-decimal string format expected by POD management APIs.
 */
export function parsePayOnDeliveryAmountInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed.toFixed(2);
}

/**
 * Validates optional minimum and maximum product subtotal inputs shared by
 * merchant POD settings and rule editors across web and mobile-admin.
 */
export function validatePayOnDeliverySubtotalBoundsInput(
  minSubtotal: string,
  maxSubtotal: string
): PayOnDeliverySubtotalValidationResult {
  const hasMin = minSubtotal.trim().length > 0;
  const hasMax = maxSubtotal.trim().length > 0;
  const minimumProductSubtotal = hasMin
    ? parsePayOnDeliveryAmountInput(minSubtotal)
    : null;
  const maximumProductSubtotal = hasMax
    ? parsePayOnDeliveryAmountInput(maxSubtotal)
    : null;

  if (hasMin && minimumProductSubtotal === null) {
    return {
      ok: false,
      code: 'INVALID_MINIMUM',
      message: 'Minimum subtotal must be a non-negative amount.',
    };
  }
  if (hasMax && maximumProductSubtotal === null) {
    return {
      ok: false,
      code: 'INVALID_MAXIMUM',
      message: 'Maximum subtotal must be a non-negative amount.',
    };
  }
  if (
    minimumProductSubtotal !== null &&
    maximumProductSubtotal !== null &&
    Number(minimumProductSubtotal) > Number(maximumProductSubtotal)
  ) {
    return {
      ok: false,
      code: 'MAXIMUM_BELOW_MINIMUM',
      message: 'Maximum subtotal must be greater than or equal to minimum.',
    };
  }

  return {
    ok: true,
    minimumProductSubtotal,
    maximumProductSubtotal,
  };
}

/**
 * Creates the initial rule-editor draft state from an existing rule (or clean
 * defaults when creating a new rule).
 */
export function createPayOnDeliveryRuleEditorDraft(
  editingRule: PayOnDeliveryRule | null
): PayOnDeliveryRuleEditorDraft {
  if (!editingRule) {
    return {
      effect: 'allow',
      targetType: 'brand',
      targetId: null,
      selectedLabel: '',
      minSubtotal: '',
      maxSubtotal: '',
    };
  }

  return {
    effect: editingRule.effect,
    targetType: editingRule.targetType,
    targetId: editingRule.targetId,
    selectedLabel: editingRule.targetLabel ?? '',
    minSubtotal: editingRule.minimumProductSubtotal ?? '',
    maxSubtotal: editingRule.maximumProductSubtotal ?? '',
  };
}

/**
 * Validates rule-editor fields and builds the normalized rule upsert input.
 */
export function validatePayOnDeliveryRuleEditorSubmit(params: {
  editingRule: Pick<PayOnDeliveryRule, 'id' | 'rowVersion' | 'active'> | null;
  targetType: PayOnDeliveryTargetType;
  targetId: string | null;
  effect: PayOnDeliveryRuleEffect;
  minSubtotal: string;
  maxSubtotal: string;
}): PayOnDeliveryRuleEditorValidationResult {
  const {
    editingRule,
    targetType,
    targetId,
    effect,
    minSubtotal,
    maxSubtotal,
  } = params;

  if (targetType !== 'all' && !targetId) {
    return {
      ok: false,
      code: 'MISSING_TARGET',
      targetType,
      message: `Select a ${targetType} before saving.`,
    };
  }

  let minimumProductSubtotal: string | null = null;
  let maximumProductSubtotal: string | null = null;

  if (effect === 'allow') {
    const bounds = validatePayOnDeliverySubtotalBoundsInput(
      minSubtotal,
      maxSubtotal
    );
    if (!bounds.ok) {
      return bounds;
    }
    minimumProductSubtotal = bounds.minimumProductSubtotal;
    maximumProductSubtotal = bounds.maximumProductSubtotal;
  }

  return {
    ok: true,
    input: {
      ruleId: editingRule?.id ?? null,
      expectedRowVersion: editingRule?.rowVersion ?? 0,
      targetType,
      targetId: targetType === 'all' ? null : targetId,
      effect,
      minimumProductSubtotal,
      maximumProductSubtotal,
      active: editingRule ? editingRule.active : true,
    },
  };
}
