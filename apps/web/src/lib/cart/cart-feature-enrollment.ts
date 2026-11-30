import type { SupabaseClient } from '@supabase/supabase-js';
import {
  type MerchantFeatureSource,
  merchantHasFeature,
} from '@/lib/merchant-has-feature';

export type CartEnrollmentRequirement =
  | 'anonymous'
  | 'shared_cart'
  | 'shared_cart_accounts'
  | 'shared_cart_realtime';

/**
 * Enrollment lookup backed by the public merchants read (the same
 * feature fields the storefront shell already receives client-side).
 */
export function createAnonMerchantFeatureLookup(
  client: SupabaseClient
): (merchantId: string) => Promise<MerchantFeatureSource | null> {
  return async (merchantId: string) => {
    const { data, error } = await client
      .from('merchants')
      .select('premium_features, plan_tier, plan_expires_at, feature_settings')
      .eq('id', merchantId)
      .maybeSingle();
    if (error) {
      throw new Error('merchant feature lookup failed', { cause: error });
    }
    return (data as MerchantFeatureSource | null) ?? null;
  };
}

export function hasRequiredCartEnrollment(
  features: MerchantFeatureSource | null | undefined,
  requirement: CartEnrollmentRequirement = 'anonymous'
): boolean {
  if (!features) return false;
  switch (requirement) {
    case 'anonymous':
      return (
        merchantHasFeature(features, 'shared_cart') ||
        merchantHasFeature(features, 'edge_anonymous_cart')
      );
    case 'shared_cart':
      return merchantHasFeature(features, 'shared_cart');
    case 'shared_cart_accounts':
      return (
        merchantHasFeature(features, 'shared_cart') &&
        merchantHasFeature(features, 'shared_cart_accounts')
      );
    case 'shared_cart_realtime':
      return (
        merchantHasFeature(features, 'shared_cart') &&
        merchantHasFeature(features, 'shared_cart_realtime')
      );
  }
}

export function isMerchantEdgeStorefrontEnabled(
  features: MerchantFeatureSource | null | undefined
): boolean {
  if (!features) return false;
  return (
    merchantHasFeature(features, 'edge_anonymous_cart') ||
    features.feature_settings?.custom_storefront_edge_enabled === true
  );
}
