import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isOxygenStorefrontStagingEnabled } from '@/config/oxygen-storefront-staging';
import { resolveOxygenEnvironment } from './environment';

/**
 * Checks whether conversational / chat Oxygen checkout is enabled for a merchant.
 * Local staging acts only as a dev override; production requires the runtime
 * gate plus affirmative `oxygen_storefront_pilot_available` admission.
 */
export async function isChatOxygenMerchantAvailable(
  supabase: Pick<SupabaseClient, 'rpc'>,
  merchantId: string
): Promise<boolean> {
  if (isOxygenStorefrontStagingEnabled()) return true;
  if (
    resolveOxygenEnvironment() !== 'production' ||
    process.env.OXYGEN_PRODUCTION_RUNTIME_ENABLED !== 'true'
  ) {
    return false;
  }
  try {
    const { data, error } = await supabase.rpc(
      'oxygen_storefront_pilot_available',
      { p_merchant_id: merchantId }
    );
    return !error && data === true;
  } catch {
    return false;
  }
}
