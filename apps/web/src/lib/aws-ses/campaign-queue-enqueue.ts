import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { type AwsSesConfig, getAwsSesConfig } from '@/lib/aws-ses/config';
import { fetchAllProcessedRecipientEmails } from './campaign-delivery-store';
import {
  type DispatchCampaignResult,
  EMAIL_CAMPAIGN_SELECT,
  type EmailCampaignRow,
  ensureMerchantEmailTenant,
} from './campaign-tenant';
import { resolveSegmentRecipients } from './segment-recipients';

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
  if (tenant.reputation_status === 'paused') {
    throw new Error(
      tenant.reputation_pause_reason ||
        'Sending is paused due to bounce or complaint threshold'
    );
  }

  const eligibleRecipients = await resolveSegmentRecipients(
    supabase,
    merchantId,
    campaign.segment
  );
  const alreadyProcessed = await fetchAllProcessedRecipientEmails(
    supabase,
    campaignId
  );
  const remainingEligible = eligibleRecipients.filter(
    (r) => !alreadyProcessed.has(r.email)
  ).length;

  const nextStatus: EmailCampaignRow['status'] =
    remainingEligible === 0 && campaign.status === 'sent' ? 'sent' : 'sending';

  const { error: updateError } = await supabase
    .from('email_campaigns')
    .update({
      tenant_id: tenant.id,
      status: nextStatus,
      total_recipients: eligibleRecipients.length,
      updated_at: new Date().toISOString(),
    })
    .eq('id', campaignId);

  if (updateError) {
    throw new Error(`Failed to queue campaign: ${updateError.message}`);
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
