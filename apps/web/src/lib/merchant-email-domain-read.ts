import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  type MerchantEmailDomain,
  type Row,
  rowToDomain,
  SELECT,
  TABLE,
} from '@/lib/merchant-email-domain-shared';
import { createClient as createServerClient } from '@/lib/supabase/server';

/** The merchant's current sending-domain config, or null if none registered. */
export async function getMerchantEmailDomain(
  merchantId: string,
  scopedSupabase?: SupabaseClient
): Promise<MerchantEmailDomain | null> {
  const supabase = scopedSupabase ?? (await createServerClient());
  const { data, error } = await supabase
    .from(TABLE)
    .select(SELECT)
    .eq('merchant_id', merchantId)
    .maybeSingle();
  if (error) {
    throw new Error(`Failed to load email domain: ${error.message}`);
  }
  return data ? rowToDomain(data as Row) : null;
}
