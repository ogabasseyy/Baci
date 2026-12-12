import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { type AwsSesConfig, getAwsSesConfig } from '@/lib/aws-ses/config';
import {
  type DispatchCampaignResult,
  EMAIL_CAMPAIGN_SELECT,
  type EmailCampaignRow,
  ensureMerchantEmailTenant,
} from './campaign-tenant';

export async function queueEmailCampaignForWorker({
  campaignId,
  merchantId,
  supabase,
  config = getAwsSesConfig(),
}: {
  campaignId: string;
  merchantId: string;
  supabase: SupabaseClient;
  config?: AwsSesConfig;
}): Promise<DispatchCampaignResult> {
  if (!config.unsubscribeSecret) {
    throw new Error(
      'AWS_SES_UNSUBSCRIBE_SECRET is required before queueing marketing campaigns'
    );
  }

  const { data: campaign, error: campaignError } = await supabase
    .from('email_campaigns')
    .select(EMAIL_CAMPAIGN_SELECT)
    .eq('id', campaignId)
    .eq('merchant_id', merchantId)
    .maybeSingle<EmailCampaignRow>();

  if (campaignError) {
    throw new Error(`Failed to load campaign: ${campaignError.message}`);
  }
  if (!campaign) {
    throw new Error('Campaign not found');
  }

  const tenant = await ensureMerchantEmailTenant(supabase, merchantId, config);
  if (!config.configured && tenant.verification_status !== 'verified') {
    throw new Error('Worker delivery requires a verified tenant');
  }
  if (tenant.reputation_status === 'paused') {
    throw new Error(
      tenant.reputation_pause_reason ||
        'Sending is paused due to bounce or complaint threshold'
    );
  }

  // Membership is frozen by the scoped worker on first dispatch.
  const remainingEligible = Math.max(
    0,
    campaign.total_recipients - campaign.sent_count
  );
  const nextStatus = campaign.status === 'sent' ? 'sent' : 'sending';

  const { data: updated, error: updateError } = await supabase
    .from('email_campaigns')
    .update({
      tenant_id: tenant.id,
      status: nextStatus,
      updated_at: new Date().toISOString(),
    })
    .eq('id', campaignId)
    .select('id, status')
    .maybeSingle();

  if (updateError) {
    throw new Error(`Failed to queue campaign: ${updateError.message}`);
  }

  if (updated?.id !== campaignId || updated.status !== nextStatus) {
    throw new Error('Campaign was not updated');
  }

  return {
    mode: 'queued',
    campaignId,
    attempted: 0,
    sent: 0,
    failed: 0,
    remainingEligible,
    status: nextStatus,
  };
}
