import type { ReceiptPolicyLinks } from '@baci/shared/receipt';
import { buildMerchantTrustProfile } from './build-merchant-trust-profile';
import type { MerchantTrustProfileSource } from './merchant-trust-profile-types';

export function getEnabledReceiptPolicyLinks(
  merchant: MerchantTrustProfileSource,
  baseUrl?: string
): ReceiptPolicyLinks | undefined {
  const preferences = merchant.trust_profile?.receipt_policy_links;
  if (preferences?.warranty !== true && preferences?.returns !== true) {
    return undefined;
  }

  const { derivedLinks } = buildMerchantTrustProfile(merchant, baseUrl);
  const warranty =
    preferences.warranty === true ? derivedLinks.warranty : undefined;
  const returns =
    preferences.returns === true ? derivedLinks.returns : undefined;
  return warranty || returns ? { warranty, returns } : undefined;
}
