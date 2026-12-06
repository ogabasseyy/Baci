import type { ProformaPolicyLinks } from '@baci/shared/receipt';
import { buildMerchantTrustProfile } from './build-merchant-trust-profile';
import type { MerchantTrustProfileSource } from './merchant-trust-profile-types';

export function getPublishedProformaPolicyLinks(
  merchant: MerchantTrustProfileSource,
  baseUrl?: string
): ProformaPolicyLinks | undefined {
  const {
    derivedLinks: { terms, returns },
  } = buildMerchantTrustProfile(merchant, baseUrl);
  return terms || returns ? { terms, returns } : undefined;
}
