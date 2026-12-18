import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { emailCampaignBatchSchema } from '@/schemas/email-campaign-batch';

export async function readCampaignBatch(
  db: SupabaseClient,
  campaignId: string,
  limit = 200
) {
  const { data, error } = await db.rpc('email_worker_batch', {
    p_campaign: campaignId,
    p_limit: Math.max(1, Math.min(500, limit)),
  });
  if (
    error?.message === 'Sending paused' ||
    error?.message === 'Sending paused pending provider reconciliation'
  )
    throw new Error(error.message);
  if (error)
    throw new Error('Unable to reserve campaign batch', { cause: error });
  return emailCampaignBatchSchema.parse(data);
}
