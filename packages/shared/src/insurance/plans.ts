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
 * Validates whether a requested planId is an eligible fixed-tier plan for the
 * given device price, returning the fixed plan ID or null (meaning full value).
 */
export function resolveEligibleAssurancePlanId(options: {
  unitPrice: number;
  planId?: string | null;
}): FixedAssurancePlanId | null {
  const safePrice =
    Number.isFinite(options.unitPrice) && options.unitPrice > 0
      ? options.unitPrice
      : 0;
  if (!isFixedAssurancePlanId(options.planId)) {
    return null;
  }
  const fixedPlan = getFixedAssurancePlan(options.planId);
  const fivePercentFee = roundCurrency(safePrice * GADGET_ASSURANCE_RATE);
  if (
    safePrice >= fixedPlan.minItemValueNgn &&
    fixedPlan.fixedFeeNgn < fivePercentFee
  ) {
    return fixedPlan.id;
  }
  return null;
}

/**
 * Returns the persisted coverage cap for fixed-tier plans, or full insured
 * device value for full-value / legacy plans without a fixed plan ID.
 */
export function resolveAssuranceCoverageAmount(options: {
  insuredValue: number;
  assurancePlanId?: string | null;
}): number {
  const safeValue =
    Number.isFinite(options.insuredValue) && options.insuredValue > 0
      ? options.insuredValue
      : 0;
  if (isFixedAssurancePlanId(options.assurancePlanId)) {
    return Math.min(
      safeValue,
      getFixedAssurancePlan(options.assurancePlanId).coverageCapNgn
    );
  }
  return safeValue;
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

  const fixedPlanId = resolveEligibleAssurancePlanId({
    unitPrice: safePrice,
    planId: options.planId,
  });
  if (fixedPlanId) {
    return roundCurrency(
      getFixedAssurancePlan(fixedPlanId).fixedFeeNgn * safeQty
    );
  }

  return roundCurrency(safePrice * safeQty * GADGET_ASSURANCE_RATE);
}
