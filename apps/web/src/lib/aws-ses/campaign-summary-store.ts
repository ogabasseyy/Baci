import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { AwsSesConfig } from '@/lib/aws-ses/config';
import { isEmailSuppressed } from '@/lib/email-suppression';
import { getRemainingQuota } from './campaign-delivery-store';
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
  if (
    await isEmailSuppressed(normalizedTest, params.merchantId, params.supabase)
  ) {
    throw new Error('Cannot send test email to a suppressed address');
  }
  const remainingQuota = await getRemainingQuota(
    params.supabase,
    params.merchantId,
    params.tenant,
    1
  );
  if (remainingQuota <= 0) {
    throw new Error(
      'Daily warm-up or monthly fair-use send limit reached for this tenant'
    );
  }
  const { rendered, listUnsubscribeUrl } = renderCampaignForRecipient({
    config: params.config,
    campaign: params.campaign,
    merchantId: params.merchantId,
    storeName: params.fromName,
    recipientEmail: normalizedTest,
  });
  await sendSesEmail({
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

const ACCEPTED_DELIVERY_STATUSES = [
  'sent',
  'delivered',
  'bounced',
  'complained',
  'suppressed',
] as const;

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
    fallbackSentCount: number;
  }
): Promise<{ sentCount: number }> {
  let persistedSentCount = params.fallbackSentCount;
  let effectiveStatus = params.status;
  const countQuery = supabase
    .from('email_campaign_deliveries')
    .select('id', { count: 'exact', head: true })
    .eq('campaign_id', params.campaignId);
  if (typeof countQuery.in === 'function') {
    const { count, error: countError } = await countQuery.in('status', [
      ...ACCEPTED_DELIVERY_STATUSES,
    ]);
    if (countError) {
      throw new Error(
        `Failed to reconcile campaign sent count: ${countError.message}`
      );
    }
    if (typeof count === 'number') {
      persistedSentCount = Math.max(params.fallbackSentCount, count);
    }
  }

  if (effectiveStatus === 'sent') {
    const inFlightQuery = supabase
      .from('email_campaign_deliveries')
      .select('id', { count: 'exact', head: true })
      .eq('campaign_id', params.campaignId);
    if (typeof inFlightQuery.eq === 'function') {
      const { count: inFlightCount, error: inFlightError } =
        await inFlightQuery.eq('status', 'processing');
      if (inFlightError) {
        throw new Error(
          `Failed to verify in-flight deliveries: ${inFlightError.message}`
        );
      }
      if ((inFlightCount ?? 0) > 0) {
        effectiveStatus = 'sending';
      }
    }
  }

  const now = new Date().toISOString();
  const { error: updateError } = await supabase
    .from('email_campaigns')
    .update({
      tenant_id: params.tenantId,
      status: effectiveStatus,
      total_recipients: params.totalRecipients,
      sent_count: persistedSentCount,
      updated_at: now,
      ...(effectiveStatus === 'sent' ? { completed_at: now } : {}),
    })
    .eq('id', params.campaignId);

  if (updateError) {
    throw new Error(
      `Failed to persist campaign summary: ${updateError.message}`
    );
  }

  return { sentCount: persistedSentCount };
}
