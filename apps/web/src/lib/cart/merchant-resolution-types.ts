import type { MerchantFeatureSource } from '@/lib/merchant-has-feature';
import type { CartEnrollmentRequirement } from './cart-feature-enrollment';
import type { CartMerchantContext } from './principal';

export interface CartRouteMerchant extends CartMerchantContext {
  customDomain: string | null;
  edgeStorefrontEnabled?: boolean;
  matchedAliasSlug?: string;
}

export type MerchantResolutionError =
  | 'merchant_unresolved'
  | 'merchant_unavailable'
  | 'temporarily_unavailable';

export interface MerchantRpcClient {
  rpc(
    functionName:
      | 'resolve_storefront_auth_merchant'
      | 'resolve_storefront_cart_preview_merchant',
    args: { p_identifier: string }
  ): PromiseLike<{ data: unknown; error: unknown }>;
}

export interface ResolveCartMerchantDeps {
  rpcClient: MerchantRpcClient;
  resolveAlias: (slug: string) => Promise<string | null>;
  rootDomain?: string;
  /** Teardown-only: revocation stays possible after unpublishing. */
  allowUnpublished?: boolean;
  /** Pre-parsed merchantSlug hint from the JSON body, if any. */
  bodyHint?: string | null;
  /** Enrollment lookup; defaults to single-browser anonymous cart enrollment
   * (`shared_cart` or `edge_anonymous_cart`) unless a paid shared-cart tier
   * is explicitly required (`requiredFeature`). */
  loadMerchantFeatures?: (
    merchantId: string
  ) => Promise<MerchantFeatureSource | null>;
  requiredFeature?: CartEnrollmentRequirement;
}
