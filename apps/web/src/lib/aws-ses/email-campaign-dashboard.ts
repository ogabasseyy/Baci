import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { SANTA_PRESETS_SUMMARY } from '@/config/santa-email-presets';
import {
  EMAIL_CAMPAIGN_SELECT,
  EMAIL_TENANT_SELECT,
  type EmailCampaignRow,
  type EmailTenantRow,
} from './campaign-tenant';
import { getAwsSesConfig } from './config';

export async function loadEmailCampaignDashboard(
  supabase: SupabaseClient,
  merchantId: string
) {
  const [tenant, campaigns] = await Promise.all([
    supabase
      .from('email_tenants')
      .select(EMAIL_TENANT_SELECT)
      .eq('merchant_id', merchantId)
      .maybeSingle<EmailTenantRow>(),
    supabase
      .from('email_campaigns')
      .select(EMAIL_CAMPAIGN_SELECT)
      .eq('merchant_id', merchantId)
      .order('created_at', { ascending: false })
      .limit(50),
  ]);
  if (tenant.error || campaigns.error)
    throw new Error('Failed to load email campaigns');

  return {
    sesConfigured: getAwsSesConfig().configured,
    tenant: tenant.data ?? null,
    campaigns: (campaigns.data ?? []) as EmailCampaignRow[],
    santaPresets: SANTA_PRESETS_SUMMARY,
  };
}

export type EmailCampaignDashboard = Awaited<
  ReturnType<typeof loadEmailCampaignDashboard>
>;
