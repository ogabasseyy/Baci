import mycoverai from '@mycoverai/mca-javascript-sdk';
import type { CustomerInsurancePolicyDto } from './customer-insurance-types';

export type MyCoverSdkAction = 'claim' | 'renewal';

export interface LaunchMyCoverSdkParams {
  action?: MyCoverSdkAction;
  publicKey: string;
  productId: string;
  policyId?: string | null;
  policyNumber?: string | null;
  claimId?: string | null;
  claimType?: 'Gadget' | 'Vehicle' | 'Travel';
  email?: string | null;
  phone?: string | null;
  customerName?: string | null;
  paymentOption?: 'wallet' | 'gateway';
  callback?: () => void;
  onClose?: (arg: string) => void;
}

type MyCoverSdkConfig = Parameters<typeof mycoverai>[0];
type ExtendedMyCoverSdkConfig = Omit<MyCoverSdkConfig, 'action'> & {
  action?: NonNullable<MyCoverSdkConfig['action']> | 'renewal';
};

function cleanOptional(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * Launches the MyCover JS SDK with full customer and policy prefill so
 * claim and renewal flows minimize manual re-entry.
 */
export function launchMyCoverSdkFlow(params: LaunchMyCoverSdkParams): void {
  const action = params.action ?? 'claim';
  const customerName = cleanOptional(params.customerName);
  const firstName = customerName?.split(/\s+/)[0] || undefined;

  const config: ExtendedMyCoverSdkConfig = {
    action,
    pk: params.publicKey.trim(),
    pid: [params.productId.trim()],
    policy_id: cleanOptional(params.policyId),
    policy_number: cleanOptional(params.policyNumber),
    claim_id: cleanOptional(params.claimId),
    claim_type: action === 'claim' ? (params.claimType ?? 'Gadget') : undefined,
    email: cleanOptional(params.email),
    phone: cleanOptional(params.phone),
    customer_name: customerName,
    first_name: firstName,
    payment_option:
      params.paymentOption ?? (action === 'renewal' ? 'gateway' : undefined),
    callback: params.callback,
    onClose: params.onClose,
  };

  mycoverai(config as MyCoverSdkConfig);
}

/**
 * Resolves public key + MyCover product fallback for a customer assurance policy
 * and launches either the Claim or Renewal SDK flow. Returns false if config is missing.
 */
export function launchCustomerPolicySdk(options: {
  policy: Pick<
    CustomerInsurancePolicyDto,
    | 'mycoverProductId'
    | 'mycoverPolicyId'
    | 'policyNumber'
    | 'claimId'
    | 'customerEmail'
    | 'customerPhone'
    | 'customerName'
  >;
  action: MyCoverSdkAction;
  publicKeyOverride?: string | null;
  callback?: () => void;
}): boolean {
  const publicKey =
    options.publicKeyOverride || process.env.NEXT_PUBLIC_MYCOVER_PUBLIC_KEY;
  const productId =
    options.policy.mycoverProductId ||
    process.env.NEXT_PUBLIC_MYCOVER_GADGET_PRODUCT_ID;

  if (!publicKey || !productId) {
    return false;
  }

  launchMyCoverSdkFlow({
    action: options.action,
    publicKey,
    productId,
    policyId: options.policy.mycoverPolicyId,
    policyNumber: options.policy.policyNumber,
    claimId: options.action === 'claim' ? options.policy.claimId : undefined,
    email: options.policy.customerEmail,
    phone: options.policy.customerPhone,
    customerName: options.policy.customerName,
    callback: options.callback,
  });

  return true;
}
