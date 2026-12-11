import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { AwsSesConfig } from '@/lib/aws-ses/config';
import {
  type DispatchCampaignResult,
  type EmailCampaignRow,
  type EmailTenantRow,
  renderCampaignForRecipient,
} from './campaign-tenant';
import { type SesFetchImplementation, sendSesEmail } from './client';

export async function dispatchTestCampaignEmail(params: {
  supabase: SupabaseClient;
  config: AwsSesConfig;
  campaign: EmailCampaignRow;
  tenant: EmailTenantRow;
  merchantId: string;
  fromAddress: string;
  fromName: string;
  testEmail: string;
  fetchImpl?: SesFetchImplementation;
}): Promise<DispatchCampaignResult> {
  const normalizedTest = params.testEmail.trim().toLowerCase();
  const { rendered, listUnsubscribeUrl } = renderCampaignForRecipient({
    config: params.config,
    campaign: params.campaign,
    merchantId: params.merchantId,
    storeName: params.fromName,
    recipientEmail: normalizedTest,
  });
  const reservation = await params.supabase
    .rpc('reserve_email_campaign_test', {
      p_campaign_id: params.campaign.id,
      p_merchant_id: params.merchantId,
      p_recipient_email: normalizedTest,
    })
    .single<{ outcome: string; reservation_id: string | null }>();
  if (reservation.error) {
    throw new Error(
      `Failed to reserve test-send quota: ${reservation.error.message}`
    );
  }
  if (reservation.data?.outcome === 'suppressed') {
    throw new Error('Cannot send test email to a suppressed address');
  }
  if (reservation.data?.outcome === 'paused') {
    throw new Error('Sending is paused due to bounce or complaint threshold');
  }
  if (
    reservation.data?.outcome !== 'reserved' ||
    !reservation.data.reservation_id
  ) {
    throw new Error(
      'Daily warm-up or monthly fair-use send limit reached for this tenant'
    );
  }
  const { messageId } = await sendSesEmail({
    config: params.config,
    fromAddress: params.fromAddress,
    fromName: params.fromName,
    replyTo: params.tenant.reply_to_email ?? undefined,
    to: normalizedTest,
    subject: `[TEST] ${rendered.subject}`,
    html: rendered.html,
    text: rendered.text,
    tenantName: params.tenant.aws_tenant_name,
    configurationSetName: params.tenant.aws_configuration_set ?? undefined,
    listUnsubscribeUrl,
    tags: {
      merchant_id: params.merchantId,
      campaign_id: params.campaign.id,
      mode: 'test',
    },
    fetchImpl: params.fetchImpl,
  });
  const receipt = await params.supabase.rpc(
    'record_email_campaign_test_message',
    {
      p_reservation_id: reservation.data.reservation_id,
      p_message_id: messageId,
    }
  );
  if (receipt.error || receipt.data !== true) {
    throw new Error(
      'SES accepted the test email but its delivery context could not be saved'
    );
  }

  return {
    mode: 'test',
    campaignId: params.campaign.id,
    attempted: 1,
    sent: 1,
    failed: 0,
    remainingEligible: 0,
    status: params.campaign.status,
  };
}

export async function reevaluateCampaignReputation(
  supabase: SupabaseClient,
  campaignId: string,
  tenantId: string
): Promise<boolean> {
  const { data: stats, error } = await supabase
    .from('email_campaigns')
    .select('sent_count, bounce_count, permanent_bounce_count, complaint_count')
    .eq('id', campaignId)
    .maybeSingle<{
      sent_count: number;
      bounce_count: number;
      permanent_bounce_count?: number;
      complaint_count: number;
    }>();

  if (error) {
    throw new Error(
      `Failed to load campaign stats for reputation check: ${error.message}`
    );
  }
  if (!stats) {
    return false;
  }

  const permanentBounces =
    stats.permanent_bounce_count ?? stats.bounce_count ?? 0;
  let pauseReason: string | null = null;
  if (stats.sent_count >= 50 && permanentBounces / stats.sent_count > 0.05) {
    pauseReason = 'Auto-paused: hard bounce rate exceeded 5%';
  } else if (
    stats.sent_count >= 100 &&
    stats.complaint_count / stats.sent_count > 0.001
  ) {
    pauseReason = 'Auto-paused: spam complaint rate exceeded 0.1%';
  }

  if (!pauseReason) {
    return false;
  }

  const { error: pauseError } = await supabase
    .from('email_tenants')
    .update({
      reputation_status: 'paused',
      reputation_pause_reason: pauseReason,
      updated_at: new Date().toISOString(),
    })
    .eq('id', tenantId);
  if (pauseError) {
    throw new Error(
      `Failed to persist tenant reputation pause: ${pauseError.message}`
    );
  }
  return true;
}

export async function persistCampaignSummary(
  supabase: SupabaseClient,
  params: {
    campaignId: string;
    tenantId: string;
    status: 'draft' | 'scheduled' | 'sending' | 'sent' | 'paused' | 'failed';
    totalRecipients: number;
  }
): Promise<{ sentCount: number; status: EmailCampaignRow['status'] }> {
  type Summary = Pick<EmailCampaignRow, 'sent_count' | 'status'>;
  const now = new Date().toISOString();
  const result = await supabase
    .from('email_campaigns')
    .update({
      tenant_id: params.tenantId,
      status: params.status,
      total_recipients: params.totalRecipients,
      // Updating the counter invokes the database reconciliation trigger.
      sent_count: 0,
      updated_at: now,
      ...(params.status === 'sent' ? { completed_at: now } : {}),
    })
    .eq('id', params.campaignId)
    .select('sent_count, status')
    .maybeSingle<Summary>();
  if (result.error) {
    throw new Error(
      `Failed to persist campaign summary: ${result.error.message}`
    );
  }

  // The worker can read a campaign another worker completed while this batch
  // was running. Its write policy prevents changing the completed row.
  const summary = result.data
    ? result
    : await supabase
        .from('email_campaigns')
        .select('sent_count, status')
        .eq('id', params.campaignId)
        .single<Summary>();
  if (summary.error || !summary.data) {
    throw new Error(
      `Failed to read campaign summary: ${summary.error?.message ?? 'campaign not found'}`
    );
  }
  return { sentCount: summary.data.sent_count, status: summary.data.status };
}
