import type { MerchantReturnPolicy } from 'schema-dts';
import { buildMerchantReturnPolicyFromTrustProfile } from './product-schema-returns';
import {
  buildOfferShippingDetails,
  type ProductSchemaShippingDetails,
} from './product-schema-shipping';
import type { MerchantTrustProfile } from './storefront-trust/merchant-trust-profile-types';

export interface ResolveProductSchemaOfferPoliciesInput {
  country: string;
  currency: string;
  shippingDetails?: ProductSchemaShippingDetails;
  trustProfile?: MerchantTrustProfile;
}

export interface ResolvedProductSchemaOfferPolicies {
  shippingDetails?: ProductSchemaShippingDetails;
  hasMerchantReturnPolicy?: MerchantReturnPolicy;
}

export function resolveProductSchemaOfferPolicies({
  country,
  currency,
  shippingDetails,
  trustProfile,
}: ResolveProductSchemaOfferPoliciesInput): ResolvedProductSchemaOfferPolicies {
  return {
    shippingDetails:
      shippingDetails ??
      buildOfferShippingDetails(country, currency, trustProfile),
    hasMerchantReturnPolicy: buildMerchantReturnPolicyFromTrustProfile(
      country,
      trustProfile
    ),
  };
}
