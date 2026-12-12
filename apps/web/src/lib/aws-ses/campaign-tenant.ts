import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  type AwsSesConfig,
  getAwsSesConfig,
  getRootDomain,
  getZeptoMailFromDomain,
} from '@/lib/aws-ses/config';
import {
  type CustomEmailDomainEntitlementSource,
  hasCustomEmailDomainEntitlement,
} from '@/lib/feature-flags';
import { createSesTenant, type SesFetchImplementation } from './client';
import { renderEmailMergeFields } from './merge-fields';
import type { EmailCampaignSegment } from './segment-recipients';
import {
  associateSesTenantSendingResources,
  isDomainVerifiedInSes,
} from './tenant-resources';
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
  sesConfig: AwsSesConfig = getAwsSesConfig(),
  fetchImpl?: SesFetchImplementation
): Promise<EmailTenantRow> {
  const awsTenantName = `baci-${merchantId.toLowerCase()}`;
  if (sesConfig.configured && !sesConfig.configurationSet?.trim()) {
    throw new Error(
      'AWS_SES_CONFIGURATION_SET is required for marketing email'
    );
  }
  const { data: existing, error: lookupError } = await supabase
    .from('email_tenants')
    .select(EMAIL_TENANT_SELECT)
    .eq('merchant_id', merchantId)
    .maybeSingle<EmailTenantRow>();
  if (lookupError)
    throw new Error(`Failed to load email tenant: ${lookupError.message}`);
  if (existing) {
    if (existing.aws_tenant_name !== awsTenantName) {
      throw new Error('Stored SES tenant does not match its merchant');
    }
    return existing;
  }
  if (!sesConfig.configured) {
    throw new Error('Worker delivery requires a preconfigured verified tenant');
  }
  const [{ data: merchant }, { data: customDomain }] = await Promise.all([
    supabase
      .from('merchants')
      .select('business_name, email, support_email')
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
    typeof customDomain.domain === 'string' &&
    (await isDomainVerifiedInSes({
      config: sesConfig,
      domain: customDomain.domain,
      fetchImpl,
    }));
  const sendingDomain = hasVerifiedCustomDomain
    ? (customDomain.domain as string)
    : fallbackDomain;
  const fromName =
    typeof merchant?.business_name === 'string' && merchant.business_name.trim()
      ? merchant.business_name.trim()
      : 'Baci Store';
  const replyToEmail =
    (typeof merchant?.support_email === 'string' &&
      merchant.support_email.trim()) ||
    (typeof merchant?.email === 'string' && merchant.email.trim()) ||
    undefined;

  await createSesTenant({
    config: sesConfig,
    tenantName: awsTenantName,
    fetchImpl,
  });
  await associateSesTenantSendingResources({
    config: sesConfig,
    tenantName: awsTenantName,
    sendingDomain,
    fallbackDomain,
    fetchImpl,
  });

  const { data: created, error: insertError } = await supabase
    .from('email_tenants')
    .insert({
      merchant_id: merchantId,
      aws_tenant_name: awsTenantName,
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

export async function loadCampaignOrThrow(
  supabase: SupabaseClient,
  campaignId: string,
  merchantId: string
): Promise<EmailCampaignRow> {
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
  return campaign;
}

export async function resolveAuthorizedFromAddress(
  supabase: SupabaseClient,
  merchantId: string,
  tenant: Pick<EmailTenantRow, 'from_email' | 'sending_domain'>,
  sesConfig?: AwsSesConfig,
  fetchImpl?: SesFetchImplementation
): Promise<string> {
  const fallbackAddress = `newsletter@${getZeptoMailFromDomain()}`;
  const localPart = tenant.from_email?.split('@')[0]?.trim() || 'newsletter';

  const { data: domainRow, error: domainError } = await supabase
    .from('merchant_email_domains')
    .select(
      'domain, merchants!inner(plan_tier, plan_expires_at, premium_features)'
    )
    .eq('merchant_id', merchantId)
    .eq('status', 'verified')
    .eq('enabled', true)
    .maybeSingle<{
      domain: string | null;
      merchants:
        | CustomEmailDomainEntitlementSource
        | CustomEmailDomainEntitlementSource[]
        | null;
    }>();

  if (domainError || !domainRow?.domain) {
    return fallbackAddress;
  }

  const merchantEntitlement = Array.isArray(domainRow.merchants)
    ? (domainRow.merchants[0] ?? null)
    : (domainRow.merchants ?? null);
  if (!hasCustomEmailDomainEntitlement(merchantEntitlement)) {
    return fallbackAddress;
  }

  const { data: ownedRows, error: ownershipError } = await supabase
    .from('domains')
    .select('id')
    .eq('merchant_id', merchantId)
    .eq('domain', domainRow.domain.toLowerCase())
    .eq('status', 'active')
    .in('domain_type', ['custom', 'purchased'])
    .limit(1);

  if (ownershipError || !Array.isArray(ownedRows) || ownedRows.length === 0) {
    return fallbackAddress;
  }

  if (
    sesConfig?.configured &&
    !(await isDomainVerifiedInSes({
      config: sesConfig,
      domain: domainRow.domain,
      fetchImpl,
    }))
  ) {
    return fallbackAddress;
  }

  return `${localPart}@${domainRow.domain.toLowerCase()}`;
}

export function buildUnsubscribeUrl(
  config: AwsSesConfig,
  params: { email: string; merchantId: string; campaignId: string }
): string | undefined {
  if (!config.unsubscribeSecret) return undefined;
  const token = createUnsubscribeToken(params, config.unsubscribeSecret);
  return `https://${getRootDomain()}/api/webhooks/email-unsubscribe?token=${encodeURIComponent(token)}`;
}

export function renderCampaignForRecipient(params: {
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
