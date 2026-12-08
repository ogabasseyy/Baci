import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  type AwsSesConfig,
  getAwsSesConfig,
  getRootDomain,
  getZeptoMailFromDomain,
} from '@/env';
import { type SesFetchImplementation, sendSesEmail } from './client';
import { renderEmailMergeFields } from './merge-fields';
import {
  type EmailCampaignSegment,
  resolveSegmentRecipients,
} from './segment-recipients';
import { createUnsubscribeToken } from './unsubscribe-token';

export interface EmailTenantRow {
  id: string;
  merchant_id: string | null;
  aws_tenant_name: string;
  aws_configuration_set: string | null;
  sending_domain: string | null;
  from_email: string | null;
  from_name: string | null;
  reply_to_email: string | null;
  verification_status: 'pending' | 'verified' | 'failed';
  reputation_status: 'healthy' | 'warning' | 'paused';
  reputation_pause_reason: string | null;
  plan_contact_limit: number;
  monthly_send_limit: number;
  daily_warmup_limit: number;
}

export interface EmailCampaignRow {
  id: string;
  merchant_id: string;
  tenant_id: string | null;
  name: string;
  template_key: string | null;
  subject: string;
  preview_text: string | null;
  html_body: string;
  text_body: string;
  segment: EmailCampaignSegment;
  status: 'draft' | 'scheduled' | 'sending' | 'sent' | 'paused' | 'failed';
  total_recipients: number;
  sent_count: number;
  delivered_count: number;
  bounce_count: number;
  complaint_count: number;
  unsubscribe_count: number;
  created_at: string;
}

export interface DispatchCampaignResult {
  mode: 'test' | 'batch' | 'queued';
  campaignId: string;
  attempted: number;
  sent: number;
  failed: number;
  remainingEligible: number;
  status: EmailCampaignRow['status'];
  quotaReached?: boolean;
}

export const EMAIL_TENANT_SELECT =
  'id, merchant_id, aws_tenant_name, aws_configuration_set, sending_domain, from_email, from_name, reply_to_email, verification_status, reputation_status, reputation_pause_reason, plan_contact_limit, monthly_send_limit, daily_warmup_limit' as const;

export const EMAIL_CAMPAIGN_SELECT =
  'id, merchant_id, tenant_id, name, template_key, subject, preview_text, html_body, text_body, segment, status, total_recipients, sent_count, delivered_count, bounce_count, complaint_count, unsubscribe_count, created_at' as const;

export async function ensureMerchantEmailTenant(
  supabase: SupabaseClient,
  merchantId: string,
  sesConfig: AwsSesConfig = getAwsSesConfig()
): Promise<EmailTenantRow> {
  const { data: existing, error: lookupError } = await supabase
    .from('email_tenants')
    .select(EMAIL_TENANT_SELECT)
    .eq('merchant_id', merchantId)
    .maybeSingle<EmailTenantRow>();

  if (lookupError) {
    throw new Error(`Failed to load email tenant: ${lookupError.message}`);
  }
  if (existing) {
    return existing;
  }

  const [{ data: merchant }, { data: customDomain }] = await Promise.all([
    supabase
      .from('merchants')
      .select('business_name, slug, email, support_email')
      .eq('id', merchantId)
      .maybeSingle(),
    supabase
      .from('merchant_email_domains')
      .select('domain, status, enabled')
      .eq('merchant_id', merchantId)
      .maybeSingle(),
  ]);

  const fallbackDomain = getZeptoMailFromDomain();
  const hasVerifiedCustomDomain =
    customDomain?.status === 'verified' &&
    customDomain.enabled === true &&
    typeof customDomain.domain === 'string';
  const sendingDomain = hasVerifiedCustomDomain
    ? (customDomain.domain as string)
    : fallbackDomain;
  const rawSlug =
    typeof merchant?.slug === 'string' && merchant.slug.trim()
      ? merchant.slug
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9-]/g, '-')
      : merchantId.slice(0, 8);
  const awsTenantName = `baci-${rawSlug}-${merchantId.slice(0, 6)}`;
  const fromName =
    typeof merchant?.business_name === 'string' && merchant.business_name.trim()
      ? merchant.business_name.trim()
      : 'Baci Store';
  const replyToEmail =
    (typeof merchant?.support_email === 'string' &&
      merchant.support_email.trim()) ||
    (typeof merchant?.email === 'string' && merchant.email.trim()) ||
    undefined;

  const { data: created, error: insertError } = await supabase
    .from('email_tenants')
    .insert({
      merchant_id: merchantId,
      aws_tenant_name: awsTenantName,
      aws_configuration_set: sesConfig.configurationSet ?? null,
      sending_domain: sendingDomain,
      from_email: `newsletter@${sendingDomain}`,
      from_name: fromName,
      reply_to_email: replyToEmail ?? null,
      verification_status: hasVerifiedCustomDomain ? 'verified' : 'pending',
    })
    .select(EMAIL_TENANT_SELECT)
    .single<EmailTenantRow>();

  if (insertError || !created) {
    throw new Error(
      `Failed to initialize email tenant: ${insertError?.message ?? 'unknown error'}`
    );
  }
  return created;
}

function buildUnsubscribeUrl(
  config: AwsSesConfig,
  params: { email: string; merchantId: string; campaignId: string }
): string | undefined {
  if (!config.unsubscribeSecret) return undefined;
  const token = createUnsubscribeToken(params, config.unsubscribeSecret);
  const rootDomain = getRootDomain();
  return `https://${rootDomain}/api/webhooks/email-unsubscribe?token=${encodeURIComponent(token)}`;
}

async function getRemainingQuota(
  supabase: SupabaseClient,
  merchantId: string,
  tenant: EmailTenantRow,
  batchLimit?: number
): Promise<number> {
  const now = new Date();
  const startOfMonth = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)
  ).toISOString();
  const startOfDay = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  ).toISOString();

  const [monthRes, dayRes] = await Promise.all([
    supabase
      .from('email_campaign_deliveries')
      .select('id', { count: 'exact', head: true })
      .eq('merchant_id', merchantId)
      .in('status', ['sent', 'delivered'])
      .gte('sent_at', startOfMonth),
    supabase
      .from('email_campaign_deliveries')
      .select('id', { count: 'exact', head: true })
      .eq('merchant_id', merchantId)
      .in('status', ['sent', 'delivered'])
      .gte('sent_at', startOfDay),
  ]);

  const monthRemaining = Math.max(
    0,
    tenant.monthly_send_limit - (monthRes.count ?? 0)
  );
  const dayRemaining = Math.max(
    0,
    tenant.daily_warmup_limit - (dayRes.count ?? 0)
  );
  return Math.min(monthRemaining, dayRemaining, batchLimit ?? 200);
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function renderCampaignForRecipient(params: {
  config: AwsSesConfig;
  campaign: Pick<
    EmailCampaignRow,
    'id' | 'subject' | 'html_body' | 'text_body'
  >;
  merchantId: string;
  storeName: string;
  recipientEmail: string;
  recipientName?: string | null;
}) {
  const listUnsubscribeUrl = buildUnsubscribeUrl(params.config, {
    email: params.recipientEmail,
    merchantId: params.merchantId,
    campaignId: params.campaign.id,
  });
  const rendered = renderEmailMergeFields(
    {
      subject: params.campaign.subject,
      html: params.campaign.html_body,
      text: params.campaign.text_body,
    },
    {
      recipientEmail: params.recipientEmail,
      recipientName: params.recipientName ?? null,
      storeName: params.storeName,
      unsubscribeUrl: listUnsubscribeUrl,
    }
  );
  return { rendered, listUnsubscribeUrl };
}

export async function dispatchEmailCampaign({
  campaignId,
  merchantId,
  supabase,
  testEmail,
  batchLimit,
  paceDelayMs = 0,
  returnOnQuotaReached = false,
  config = getAwsSesConfig(),
  fetchImpl,
  sleepImpl = defaultSleep,
}: {
  campaignId: string;
  merchantId: string;
  supabase: SupabaseClient;
  testEmail?: string;
  batchLimit?: number;
  paceDelayMs?: number;
  returnOnQuotaReached?: boolean;
  config?: AwsSesConfig;
  fetchImpl?: SesFetchImplementation;
  sleepImpl?: (ms: number) => Promise<void>;
}): Promise<DispatchCampaignResult> {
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

  const fromAddress =
    tenant.from_email || `newsletter@${getZeptoMailFromDomain()}`;
  const fromName = tenant.from_name || 'Baci Store';

  if (testEmail) {
    const normalizedTest = testEmail.trim().toLowerCase();
    const { rendered, listUnsubscribeUrl } = renderCampaignForRecipient({
      config,
      campaign,
      merchantId,
      storeName: fromName,
      recipientEmail: normalizedTest,
    });
    await sendSesEmail({
      config,
      fromAddress,
      fromName,
      replyTo: tenant.reply_to_email ?? undefined,
      to: normalizedTest,
      subject: `[TEST] ${rendered.subject}`,
      html: rendered.html,
      text: rendered.text,
      tenantName: tenant.aws_tenant_name,
      configurationSetName: tenant.aws_configuration_set ?? undefined,
      listUnsubscribeUrl,
      tags: { merchant_id: merchantId, campaign_id: campaignId, mode: 'test' },
      fetchImpl,
    });

    return {
      mode: 'test',
      campaignId,
      attempted: 1,
      sent: 1,
      failed: 0,
      remainingEligible: 0,
      status: campaign.status,
    };
  }

  const eligibleRecipients = await resolveSegmentRecipients(
    supabase,
    merchantId,
    campaign.segment
  );

  const { data: existingDeliveries, error: deliveryLookupError } =
    await supabase
      .from('email_campaign_deliveries')
      .select('recipient_email, status')
      .eq('campaign_id', campaignId);

  if (deliveryLookupError) {
    throw new Error(
      `Failed to load campaign deliveries: ${deliveryLookupError.message}`
    );
  }

  const alreadyProcessed = new Set(
    (existingDeliveries ?? [])
      .filter((row) => row.status !== 'pending' && row.status !== 'failed')
      .map((row) => String(row.recipient_email).trim().toLowerCase())
  );
  const pendingRecipients = eligibleRecipients.filter(
    (r) => !alreadyProcessed.has(r.email)
  );

  const quota = await getRemainingQuota(
    supabase,
    merchantId,
    tenant,
    batchLimit
  );
  if (quota <= 0 && pendingRecipients.length > 0) {
    if (returnOnQuotaReached) {
      return {
        mode: 'batch',
        campaignId,
        attempted: 0,
        sent: 0,
        failed: 0,
        remainingEligible: pendingRecipients.length,
        status: 'sending',
        quotaReached: true,
      };
    }
    throw new Error(
      'Daily warm-up or monthly fair-use send limit reached for this tenant'
    );
  }

  const batch = pendingRecipients.slice(0, quota);
  let sentNow = 0;
  let failedNow = 0;

  for (let index = 0; index < batch.length; index += 1) {
    const recipient = batch[index];
    const sentAt = new Date().toISOString();
    try {
      const { rendered, listUnsubscribeUrl } = renderCampaignForRecipient({
        config,
        campaign,
        merchantId,
        storeName: fromName,
        recipientEmail: recipient.email,
        recipientName: recipient.name,
      });
      const result = await sendSesEmail({
        config,
        fromAddress,
        fromName,
        replyTo: tenant.reply_to_email ?? undefined,
        to: recipient.email,
        toName: recipient.name,
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
        tenantName: tenant.aws_tenant_name,
        configurationSetName: tenant.aws_configuration_set ?? undefined,
        listUnsubscribeUrl,
        tags: { merchant_id: merchantId, campaign_id: campaignId },
        fetchImpl,
      });

      await supabase.from('email_campaign_deliveries').upsert(
        {
          campaign_id: campaignId,
          merchant_id: merchantId,
          recipient_email: recipient.email,
          recipient_name: recipient.name ?? null,
          status: 'sent',
          ses_message_id: result.messageId,
          sent_at: sentAt,
          error_message: null,
          updated_at: sentAt,
        },
        { onConflict: 'campaign_id,recipient_email' }
      );
      sentNow += 1;
    } catch (error) {
      failedNow += 1;
      await supabase.from('email_campaign_deliveries').upsert(
        {
          campaign_id: campaignId,
          merchant_id: merchantId,
          recipient_email: recipient.email,
          recipient_name: recipient.name ?? null,
          status: 'failed',
          error_message:
            error instanceof Error
              ? error.message.slice(0, 500)
              : 'Send failed',
          updated_at: sentAt,
        },
        { onConflict: 'campaign_id,recipient_email' }
      );
    }

    if (paceDelayMs > 0 && index < batch.length - 1) {
      await sleepImpl(paceDelayMs);
    }
  }

  const remainingEligible = Math.max(
    0,
    pendingRecipients.length - batch.length
  );
  const nextStatus: EmailCampaignRow['status'] =
    remainingEligible === 0 && failedNow === 0 ? 'sent' : 'sending';

  await supabase
    .from('email_campaigns')
    .update({
      tenant_id: tenant.id,
      status: nextStatus,
      total_recipients: eligibleRecipients.length,
      sent_count: campaign.sent_count + sentNow,
      updated_at: new Date().toISOString(),
      ...(nextStatus === 'sent'
        ? { completed_at: new Date().toISOString() }
        : {}),
    })
    .eq('id', campaignId);

  return {
    mode: 'batch',
    campaignId,
    attempted: batch.length,
    sent: sentNow,
    failed: failedNow,
    remainingEligible,
    status: nextStatus,
  };
}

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

  const { data: existingDeliveries, error: deliveryLookupError } =
    await supabase
      .from('email_campaign_deliveries')
      .select('recipient_email, status')
      .eq('campaign_id', campaignId);

  if (deliveryLookupError) {
    throw new Error(
      `Failed to load campaign deliveries: ${deliveryLookupError.message}`
    );
  }

  const alreadyProcessed = new Set(
    (existingDeliveries ?? [])
      .filter((row) => row.status !== 'pending' && row.status !== 'failed')
      .map((row) => String(row.recipient_email).trim().toLowerCase())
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
