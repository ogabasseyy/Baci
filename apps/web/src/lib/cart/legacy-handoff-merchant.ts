import type { HandoffMerchantRef } from './handoff-token';

export interface LegacyHandoffMerchantInput {
  slug: string;
  customDomain?: string | null;
  rootDomain?: string;
  edgeStorefrontEnabled?: boolean;
  forceTrustedPlatformHost?: boolean;
}

export function buildLegacyHandoffMerchantRef(
  merchant: LegacyHandoffMerchantInput
): HandoffMerchantRef {
  const forceTrustedPlatformHost = Boolean(
    merchant.forceTrustedPlatformHost || merchant.edgeStorefrontEnabled
  );
  return {
    slug: merchant.slug,
    customDomain: merchant.customDomain ?? null,
    rootDomain: merchant.rootDomain ?? 'usebaci.com',
    ...(forceTrustedPlatformHost ? { forceTrustedPlatformHost: true } : {}),
  };
}
