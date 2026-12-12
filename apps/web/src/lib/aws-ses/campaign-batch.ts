import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { emailCampaignBatchSchema } from '@/schemas/email-campaign-batch';
import type { DispatchCampaignResult } from './campaign-tenant';

export async function readCampaignBatch(
  db: SupabaseClient,
  campaignId: string,
  limit = 200
) {
  const { data, error } = await db.rpc('email_worker_batch', {
    p_campaign: campaignId,
    p_limit: Math.max(1, Math.min(500, limit)),
  });
  if (error)
    throw new Error('Unable to reserve campaign batch', { cause: error });
  return emailCampaignBatchSchema.parse(data);
}

export function deferredBatch(
  campaignId: string,
  remainingEligible: number
): DispatchCampaignResult {
  return {
    mode: 'batch',
    campaignId,
    attempted: 0,
    sent: 0,
    failed: 0,
    remainingEligible,
    status: 'sending',
    quotaReached: true,
  };
}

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
