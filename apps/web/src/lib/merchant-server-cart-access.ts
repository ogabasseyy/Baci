import type { SupabaseClient } from '@supabase/supabase-js';
import { MERCHANT_FEATURE_GATE_SELECT } from './merchant-feature-gates';
import {
  type MerchantFeatureSource,
  merchantHasFeature,
} from './merchant-has-feature';

export async function getMerchantServerCartAccess(
  supabase: SupabaseClient,
  merchantId: string
) {
  const { data: merchant, error } = await supabase
    .from('merchants')
    .select(MERCHANT_FEATURE_GATE_SELECT)
    .eq('id', merchantId)
    .single<
      Pick<
        MerchantFeatureSource,
        'plan_tier' | 'plan_expires_at' | 'premium_features'
      >
    >();

  if (error || !merchant) {
    return { allowed: false, error };
  }

  return {
    allowed:
      merchantHasFeature(merchant, 'shared_cart') ||
      merchantHasFeature(merchant, 'edge_anonymous_cart'),
    error: null,
  };
}
