import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';

export async function isSkipped(
  db: SupabaseClient,
  campaign: string,
  email: string
) {
  const { data, error } = await db
    .from('email_campaign_deliveries')
    .select('status')
    .eq('campaign_id', campaign)
    .eq('recipient_email', email)
    .maybeSingle();
  if (error)
    throw new Error('Unable to verify delivery status', { cause: error });
  return data?.status === 'suppressed';
}
