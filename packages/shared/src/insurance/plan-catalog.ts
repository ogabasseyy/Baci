export const GADGET_ASSURANCE_RATE = 0.05;
const GADGET_PLAN_MIN_VALUE_NGN = 100_000;
export const LAPTOP_BASIC_MIN_VALUE_NGN = 10_000;

export const MYCOVER_GADGET_V2_PRODUCT_ID =
  'eec0711c-1e4a-453b-a26c-2726e0a1a7cc';
export const MYCOVER_LAPTOP_BASIC_PRODUCT_ID =
  '5776bfc5-a387-4980-8ca4-708c0f083314';

export type FixedAssurancePlanId =
  | 'flexiguard_mini'
  | 'flexiguard'
  | 'flexiguard_plus'
  | 'primeprotect'
  | 'primeprotect_plus';

export type FullValueAssurancePlanId = 'gadget_v2' | 'laptop_basic';

export type AssurancePlanId = FixedAssurancePlanId | FullValueAssurancePlanId;

export const ASSURANCE_PLAN_IDS: readonly AssurancePlanId[] = [
  'flexiguard_mini',
  'flexiguard',
  'flexiguard_plus',
  'primeprotect',
  'primeprotect_plus',
  'gadget_v2',
  'laptop_basic',
] as const;

export interface FixedAssurancePlanDefinition {
  id: FixedAssurancePlanId;
  mycoverProductId: string;
  name: string;
  shortLabel: string;
  fixedFeeNgn: number;
  coverageCapNgn: number;
  minItemValueNgn: number;
}

export interface FullValueAssurancePlanDefinition {
  id: FullValueAssurancePlanId;
  mycoverProductId: string;
  name: string;
  shortLabel: string;
  rate: number;
  minItemValueNgn: number;
}

export interface AssurancePlanOption {
  planId: AssurancePlanId;
  mycoverProductId: string;
  kind: 'fixed' | 'full_value';
  name: string;
  shortLabel: string;
  feePerUnit: number;
  coverageCapNgn: number;
  recommended: boolean;
  savingsVsFullValueNgn: number;
  summary: string;
}

/**
 * Sovereign Trust fixed-tier gadget screen protection plans verified from MyCover.ai.
 * Ordered from lowest to highest coverage cap.
 */
export const FIXED_ASSURANCE_PLANS: readonly FixedAssurancePlanDefinition[] = [
  {
    id: 'flexiguard_mini',
    mycoverProductId: '1bd9437e-3654-49fc-88bb-ef270cd64c21',
    name: 'FlexiGuard Mini',
    shortLabel: 'Screen Saver',
    fixedFeeNgn: 4_000,
    coverageCapNgn: 50_000,
    minItemValueNgn: GADGET_PLAN_MIN_VALUE_NGN,
  },
  {
    id: 'flexiguard',
    mycoverProductId: '88e7008e-0cb6-4559-a146-ee2bb9770c71',
    name: 'FlexiGuard',
    shortLabel: 'Screen Saver',
    fixedFeeNgn: 8_000,
    coverageCapNgn: 100_000,
    minItemValueNgn: GADGET_PLAN_MIN_VALUE_NGN,
  },
  {
    id: 'flexiguard_plus',
    mycoverProductId: '01d11296-8f05-4ca6-9f8b-cb49d1e8b035',
    name: 'FlexiGuard Plus',
    shortLabel: 'Screen Saver',
    fixedFeeNgn: 12_000,
    coverageCapNgn: 150_000,
    minItemValueNgn: GADGET_PLAN_MIN_VALUE_NGN,
  },
  {
    id: 'primeprotect',
    mycoverProductId: 'ba773a8f-2072-4fa2-a8fb-bc7e0ab1e7b3',
    name: 'PrimeProtect',
    shortLabel: 'Screen Saver',
    fixedFeeNgn: 16_000,
    coverageCapNgn: 200_000,
    minItemValueNgn: GADGET_PLAN_MIN_VALUE_NGN,
  },
  {
    id: 'primeprotect_plus',
    mycoverProductId: '4ee0455d-2ffb-4b3b-8849-935d6269d9ad',
    name: 'PrimeProtect Plus',
    shortLabel: 'Screen Saver',
    fixedFeeNgn: 30_000,
    coverageCapNgn: 400_000,
    minItemValueNgn: GADGET_PLAN_MIN_VALUE_NGN,
  },
] as const;

export const FULL_VALUE_ASSURANCE_PLANS: Record<
  FullValueAssurancePlanId,
  FullValueAssurancePlanDefinition
> = {
  gadget_v2: {
    id: 'gadget_v2',
    mycoverProductId: MYCOVER_GADGET_V2_PRODUCT_ID,
    name: 'Gadget Cover V2',
    shortLabel: 'Full Value Cover',
    rate: GADGET_ASSURANCE_RATE,
    minItemValueNgn: GADGET_PLAN_MIN_VALUE_NGN,
  },
  laptop_basic: {
    id: 'laptop_basic',
    mycoverProductId: MYCOVER_LAPTOP_BASIC_PRODUCT_ID,
    name: 'Laptop Basic',
    shortLabel: 'Full Value Cover',
    rate: GADGET_ASSURANCE_RATE,
    minItemValueNgn: LAPTOP_BASIC_MIN_VALUE_NGN,
  },
};
