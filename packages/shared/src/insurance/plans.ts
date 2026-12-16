import {
  ASSURANCE_PLAN_IDS,
  type AssurancePlanId,
  type AssurancePlanOption,
  FIXED_ASSURANCE_PLANS,
  type FixedAssurancePlanDefinition,
  type FixedAssurancePlanId,
  FULL_VALUE_ASSURANCE_PLANS,
  GADGET_ASSURANCE_RATE,
} from './plan-catalog';

const GADGET_PLAN_THRESHOLD_NGN = 100_000;

export * from './plan-catalog';

function roundCurrency(value: number): number {
  return Math.round(value * 100) / 100;
}

export function isFixedAssurancePlanId(
  planId: unknown
): planId is FixedAssurancePlanId {
  return (
    typeof planId === 'string' &&
    FIXED_ASSURANCE_PLANS.some((plan) => plan.id === planId)
  );
}

export function isAssurancePlanId(planId: unknown): planId is AssurancePlanId {
  return (
    typeof planId === 'string' &&
    ASSURANCE_PLAN_IDS.includes(planId as AssurancePlanId)
  );
}

export function getFixedAssurancePlan(
  planId: FixedAssurancePlanId
): FixedAssurancePlanDefinition {
  const found = FIXED_ASSURANCE_PLANS.find((plan) => plan.id === planId);
  if (!found) {
    throw new Error(`Unknown fixed assurance plan: ${planId}`);
  }
  return found;
}

/**
 * Selects the highest-coverage fixed-tier Screen Saver plan whose fixed fee is
 * strictly cheaper than the 5% full-value premium for the given device price.
 */
export function selectBestFixedAssurancePlan(
  unitPrice: number
): FixedAssurancePlanDefinition | null {
  if (!Number.isFinite(unitPrice) || unitPrice < GADGET_PLAN_THRESHOLD_NGN) {
    return null;
  }

  const fullValueFee = roundCurrency(unitPrice * GADGET_ASSURANCE_RATE);
  let bestPlan: FixedAssurancePlanDefinition | null = null;
  for (const plan of FIXED_ASSURANCE_PLANS) {
    if (unitPrice >= plan.minItemValueNgn && plan.fixedFeeNgn < fullValueFee) {
      bestPlan = plan;
    }
  }
  return bestPlan;
}

/**
 * Returns up to 2 clear assurance choices for a cart/checkout device:
 * 1) Fixed-Tier Screen Saver (when strictly cheaper than 5% and >= ₦100k)
 * 2) Full Value Cover (5% of item value)
 */
export function getAssurancePlanOptionsForItem(options: {
  unitPrice: number;
  isLaptop?: boolean;
}): AssurancePlanOption[] {
  const safePrice =
    Number.isFinite(options.unitPrice) && options.unitPrice > 0
      ? options.unitPrice
      : 0;
  const fullValueDef =
    options.isLaptop && safePrice < GADGET_PLAN_THRESHOLD_NGN
      ? FULL_VALUE_ASSURANCE_PLANS.laptop_basic
      : FULL_VALUE_ASSURANCE_PLANS.gadget_v2;
  const fullValueFee = roundCurrency(safePrice * fullValueDef.rate);
  const bestFixed = selectBestFixedAssurancePlan(safePrice);

  if (!bestFixed) {
    return [
      {
        planId: fullValueDef.id,
        mycoverProductId: fullValueDef.mycoverProductId,
        kind: 'full_value',
        name: fullValueDef.name,
        shortLabel: fullValueDef.shortLabel,
        feePerUnit: fullValueFee,
        coverageCapNgn: safePrice,
        recommended: true,
        savingsVsFullValueNgn: 0,
        summary: `5% · Full ₦${safePrice.toLocaleString('en-NG')} device cover`,
      },
    ];
  }

  const savings = roundCurrency(fullValueFee - bestFixed.fixedFeeNgn);
  const recommendFixed =
    savings >= 4_000 && bestFixed.coverageCapNgn >= 150_000;

  const fixedOption: AssurancePlanOption = {
    planId: bestFixed.id,
    mycoverProductId: bestFixed.mycoverProductId,
    kind: 'fixed',
    name: bestFixed.name,
    shortLabel: bestFixed.shortLabel,
    feePerUnit: bestFixed.fixedFeeNgn,
    coverageCapNgn: bestFixed.coverageCapNgn,
    recommended: recommendFixed,
    savingsVsFullValueNgn: savings,
    summary: `₦${bestFixed.fixedFeeNgn.toLocaleString('en-NG')} flat · Up to ₦${bestFixed.coverageCapNgn.toLocaleString('en-NG')} cover`,
  };

  const fullOption: AssurancePlanOption = {
    planId: fullValueDef.id,
    mycoverProductId: fullValueDef.mycoverProductId,
    kind: 'full_value',
    name: fullValueDef.name,
    shortLabel: fullValueDef.shortLabel,
    feePerUnit: fullValueFee,
    coverageCapNgn: safePrice,
    recommended: !recommendFixed,
    savingsVsFullValueNgn: 0,
    summary: `5% · Full ₦${safePrice.toLocaleString('en-NG')} device cover`,
  };

  return recommendFixed ? [fixedOption, fullOption] : [fullOption, fixedOption];
}

/**
 * Computes total assurance fee (quantity-aware) for a line item given its optional
 * selected planId. Preserves 5% default when planId is omitted or ineligible.
 */
export function computeAssuranceFeeForItem(options: {
  unitPrice: number;
  quantity: number;
  planId?: string | null;
}): number {
  const safePrice =
    Number.isFinite(options.unitPrice) && options.unitPrice > 0
      ? options.unitPrice
      : 0;
  const safeQty =
    Number.isFinite(options.quantity) && options.quantity > 0
      ? options.quantity
      : 0;

  if (isFixedAssurancePlanId(options.planId)) {
    const fixedPlan = getFixedAssurancePlan(options.planId);
    const fivePercentFee = roundCurrency(safePrice * GADGET_ASSURANCE_RATE);
    if (
      safePrice >= fixedPlan.minItemValueNgn &&
      fixedPlan.fixedFeeNgn < fivePercentFee
    ) {
      return roundCurrency(fixedPlan.fixedFeeNgn * safeQty);
    }
  }

  return roundCurrency(safePrice * safeQty * GADGET_ASSURANCE_RATE);
}

export function getPerUnitAssuranceFee(
  totalFee: unknown,
  quantity: unknown
): number | null {
  const numericFee = Number(totalFee);
  if (!Number.isFinite(numericFee) || numericFee <= 0) return null;
  const qty = Math.max(Math.trunc(Number(quantity)) || 1, 1);
  return numericFee / qty;
}

/**
 * Resolves the fixed-tier plan that matches a stored per-unit assurance fee on
 * an existing order item, returning null when the fee matches 5% full-value cover.
 */
export function resolveAssurancePlanByFeePerUnit(options: {
  assuranceFeePerUnit?: number | null;
  insuredValue: number;
  isLaptop?: boolean;
}): FixedAssurancePlanDefinition | null {
  const fee = options.assuranceFeePerUnit;
  if (typeof fee !== 'number' || !Number.isFinite(fee) || fee <= 0) {
    return null;
  }
  if (
    !Number.isFinite(options.insuredValue) ||
    options.insuredValue < GADGET_PLAN_THRESHOLD_NGN
  ) {
    return null;
  }

  const fivePercentFee = roundCurrency(
    options.insuredValue * GADGET_ASSURANCE_RATE
  );
  if (Math.abs(fee - fivePercentFee) < 0.01) {
    return null;
  }

  for (const plan of FIXED_ASSURANCE_PLANS) {
    if (
      Math.abs(fee - plan.fixedFeeNgn) < 0.01 &&
      options.insuredValue >= plan.minItemValueNgn &&
      plan.fixedFeeNgn < fivePercentFee
    ) {
      return plan;
    }
  }

  return null;
}
