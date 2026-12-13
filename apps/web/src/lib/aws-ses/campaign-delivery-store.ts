import 'server-only';

import { setTimeout as sleep } from 'node:timers/promises';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { EmailTenantRow } from './campaign-tenant';

const PAGE_SIZE = 1000;
const PROCESSING_LEASE_MS = 15 * 60 * 1000;

function isAbandonedProcessingClaim(row: {
  status?: unknown;
  updated_at?: unknown;
  ses_message_id?: unknown;
  send_started_at?: unknown;
}): boolean {
  if (
    row.status !== 'processing' ||
    row.ses_message_id ||
    row.send_started_at
  ) {
    return false;
  }
  if (typeof row.updated_at !== 'string') {
    return false;
  }
  const updatedMs = Date.parse(row.updated_at);
  return (
    Number.isFinite(updatedMs) && Date.now() - updatedMs >= PROCESSING_LEASE_MS
  );
}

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
      .select(
        'recipient_email, status, updated_at, ses_message_id, send_started_at'
      )
      .eq('campaign_id', campaignId)
      .order('recipient_email', { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);

    if (error) {
      throw new Error(`Failed to load campaign deliveries: ${error.message}`);
    }

    const batch = data ?? [];
    for (const row of batch) {
      if (
        row.status !== 'pending' &&
        row.status !== 'failed' &&
        !isAbandonedProcessingClaim(row)
      ) {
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

export interface ClaimCampaignDeliveryResult {
  claimed: boolean;
  claimToken: string | null;
  outcome: 'claimed' | 'already_processed' | 'quota_reached' | 'paused';
}

export async function claimCampaignDelivery(
  supabase: SupabaseClient,
  params: {
    campaignId: string;
    merchantId: string;
    recipientEmail: string;
    recipientName?: string | null;
  }
): Promise<ClaimCampaignDeliveryResult> {
  const { data, error } = await supabase
    .rpc('claim_email_campaign_delivery_with_quota', {
      p_campaign_id: params.campaignId,
      p_merchant_id: params.merchantId,
      p_recipient_email: params.recipientEmail,
      p_recipient_name: params.recipientName ?? null,
    })
    .single<{
      outcome: ClaimCampaignDeliveryResult['outcome'];
      claimed: boolean;
      claim_token: string | null;
    }>();

  if (error) {
    throw new Error(
      `Failed to reserve quota and claim delivery row: ${error.message}`
    );
  }
  if (data?.claimed && !data.claim_token) {
    throw new Error('Campaign worker did not return a delivery claim token');
  }
  return {
    claimed: data?.claimed === true,
    outcome: data?.outcome ?? 'already_processed',
    claimToken: data?.claim_token ?? null,
  };
}

export async function markCampaignDeliverySendStarted(
  supabase: SupabaseClient,
  params: {
    campaignId: string;
    merchantId: string;
    recipientEmail: string;
    claimToken: string;
  }
): Promise<string | null> {
  const start = () =>
    supabase.rpc('email_worker_start_delivery', {
      p_campaign_id: params.campaignId,
      p_merchant_id: params.merchantId,
      p_recipient_email: params.recipientEmail,
      p_claim_token: params.claimToken,
    });
  let { data, error } = await start();
  // PES01 rolls back the marker transaction. Never retry an ambiguous transport error.
  for (let attempt = 0; error?.code === 'PES01' && attempt < 3; attempt++) {
    const delay = Number(error.details);
    if (!Number.isInteger(delay) || delay < 1 || delay > 1000) break;
    await sleep(delay + 10);
    ({ data, error } = await start());
  }
  if (error?.code === 'PES01') return null;
  if (error) {
    throw new Error(`Failed to persist delivery send marker: ${error.message}`);
  }
  return typeof data === 'string' ? data : null;
}

export async function recordCampaignDeliveryOutcome(
  supabase: SupabaseClient,
  params: {
    campaignId: string;
    merchantId: string;
    recipientEmail: string;
    status: 'sent' | 'failed';
    sentAt: string;
    messageId?: string;
    errorMessage?: string;
  }
): Promise<void> {
  const { data, error } = await supabase
    .from('email_campaign_deliveries')
    .update({
      status: params.status,
      ...(params.status === 'sent'
        ? {
            ses_message_id: params.messageId ?? null,
            sent_at: params.sentAt,
            error_message: null,
          }
        : {
            error_message: params.errorMessage?.slice(0, 500) ?? 'Send failed',
            send_started_at: null,
          }),
      updated_at: params.sentAt,
    })
    .eq('campaign_id', params.campaignId)
    .eq('merchant_id', params.merchantId)
    .eq('recipient_email', params.recipientEmail)
    .eq('status', 'processing')
    .eq('send_started_at', params.sentAt)
    .select('id')
    .maybeSingle<{ id: string }>();

  if (error || !data) {
    throw new Error(
      `Failed to persist delivery outcome (${params.status}): ${error?.message ?? 'delivery claim was not found'}`
    );
  }
}

export {
  persistCampaignSummary,
  reevaluateCampaignReputation,
} from './campaign-summary-store';
