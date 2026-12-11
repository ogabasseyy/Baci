import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { EmailTenantRow } from './campaign-tenant';

const PAGE_SIZE = 1000;

export async function isTenantPaused(
  supabase: SupabaseClient,
  tenantId: string
): Promise<boolean> {
  const { data } = await supabase
    .from('email_tenants')
    .select('reputation_status')
    .eq('id', tenantId)
    .maybeSingle<{ reputation_status: string }>();
  return data?.reputation_status === 'paused';
}

export async function getRemainingQuota(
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
      .not('sent_at', 'is', null)
      .gte('sent_at', startOfMonth),
    supabase
      .from('email_campaign_deliveries')
      .select('id', { count: 'exact', head: true })
      .eq('merchant_id', merchantId)
      .not('sent_at', 'is', null)
      .gte('sent_at', startOfDay),
  ]);

  if (monthRes.error || dayRes.error) {
    throw new Error(
      `Failed to verify sending quota: ${monthRes.error?.message ?? dayRes.error?.message}`
    );
  }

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

export async function fetchAllProcessedRecipientEmails(
  supabase: SupabaseClient,
  campaignId: string
): Promise<Set<string>> {
  const processed = new Set<string>();
  let offset = 0;

  while (true) {
    const { data, error } = await supabase
      .from('email_campaign_deliveries')
      .select('recipient_email, status')
      .eq('campaign_id', campaignId)
      .order('recipient_email', { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);

    if (error) {
      throw new Error(`Failed to load campaign deliveries: ${error.message}`);
    }

    const batch = data ?? [];
    for (const row of batch) {
      if (row.status !== 'pending' && row.status !== 'failed') {
        processed.add(String(row.recipient_email).trim().toLowerCase());
      }
    }
    if (batch.length < PAGE_SIZE) {
      break;
    }
    offset += PAGE_SIZE;
  }

  return processed;
}

export async function claimCampaignDelivery(
  supabase: SupabaseClient,
  params: {
    campaignId: string;
    merchantId: string;
    recipientEmail: string;
    recipientName?: string | null;
    now: string;
  }
): Promise<boolean> {
  const { error: insertError } = await supabase
    .from('email_campaign_deliveries')
    .insert({
      campaign_id: params.campaignId,
      merchant_id: params.merchantId,
      recipient_email: params.recipientEmail,
      recipient_name: params.recipientName ?? null,
      status: 'processing',
      updated_at: params.now,
    });

  if (!insertError) {
    return true;
  }

  const { data: claimed, error: updateError } = await supabase
    .from('email_campaign_deliveries')
    .update({
      status: 'processing',
      updated_at: params.now,
    })
    .eq('campaign_id', params.campaignId)
    .eq('recipient_email', params.recipientEmail)
    .in('status', ['pending', 'failed'])
    .select('id')
    .maybeSingle<{ id: string }>();

  if (updateError) {
    throw new Error(`Failed to claim delivery row: ${updateError.message}`);
  }
  return Boolean(claimed);
}

export async function recordCampaignDeliveryOutcome(
  supabase: SupabaseClient,
  params: {
    campaignId: string;
    merchantId: string;
    recipientEmail: string;
    recipientName?: string | null;
    status: 'sent' | 'failed';
    sentAt: string;
    messageId?: string;
    errorMessage?: string;
  }
): Promise<void> {
  const { error } = await supabase.from('email_campaign_deliveries').upsert(
    {
      campaign_id: params.campaignId,
      merchant_id: params.merchantId,
      recipient_email: params.recipientEmail,
      recipient_name: params.recipientName ?? null,
      status: params.status,
      ...(params.status === 'sent'
        ? {
            ses_message_id: params.messageId ?? null,
            sent_at: params.sentAt,
            error_message: null,
          }
        : {
            error_message: params.errorMessage?.slice(0, 500) ?? 'Send failed',
          }),
      updated_at: params.sentAt,
    },
    { onConflict: 'campaign_id,recipient_email' }
  );

  if (error) {
    throw new Error(
      `Failed to persist delivery outcome (${params.status}) for ${params.recipientEmail}: ${error.message}`
    );
  }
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

  if (error || !stats) {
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

  await supabase
    .from('email_tenants')
    .update({
      reputation_status: 'paused',
      reputation_pause_reason: pauseReason,
      updated_at: new Date().toISOString(),
    })
    .eq('id', tenantId);
  return true;
}

const ACCEPTED_DELIVERY_STATUSES = [
  'sent',
  'delivered',
  'bounced',
  'complained',
  'suppressed',
] as const;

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

  const now = new Date().toISOString();
  const { error: updateError } = await supabase
    .from('email_campaigns')
    .update({
      tenant_id: params.tenantId,
      status: params.status,
      total_recipients: params.totalRecipients,
      sent_count: persistedSentCount,
      updated_at: now,
      ...(params.status === 'sent' ? { completed_at: now } : {}),
    })
    .eq('id', params.campaignId);

  if (updateError) {
    throw new Error(
      `Failed to persist campaign summary: ${updateError.message}`
    );
  }

  return { sentCount: persistedSentCount };
}
