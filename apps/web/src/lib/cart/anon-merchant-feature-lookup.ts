import type { SupabaseClient } from '@supabase/supabase-js';
import type { MerchantFeatureSource } from '@/lib/merchant-has-feature';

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
      .select('premium_features, plan_tier, plan_expires_at')
      .eq('id', merchantId)
      .maybeSingle<
        Pick<
          MerchantFeatureSource,
          'premium_features' | 'plan_tier' | 'plan_expires_at'
        >
      >();
    if (error) {
      throw new Error('merchant feature lookup failed', { cause: error });
    }
    return data ?? null;
  };
}
