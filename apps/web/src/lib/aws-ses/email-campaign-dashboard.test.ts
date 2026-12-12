import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { loadEmailCampaignDashboard } from './email-campaign-dashboard';

function dashboardClient(campaignError: { message: string } | null = null) {
  const whereTenant = vi.fn().mockReturnValue({
    maybeSingle: async () => ({ data: null, error: null }),
  });
  const whereCampaign = vi.fn().mockReturnValue({
    order: () => ({ limit: async () => ({ data: [], error: campaignError }) }),
  });
  const supabase = {
    from: (table: string) => ({
      select: () => ({
        eq: table === 'email_tenants' ? whereTenant : whereCampaign,
      }),
    }),
  } as unknown as SupabaseClient;
  return { supabase, whereCampaign, whereTenant };
}

describe('loadEmailCampaignDashboard', () => {
  it('scopes both reads to the authorized merchant', async () => {
    const { supabase, whereCampaign, whereTenant } = dashboardClient();
    const data = await loadEmailCampaignDashboard(supabase, 'merchant-1');
    expect(whereCampaign).toHaveBeenCalledWith('merchant_id', 'merchant-1');
    expect(whereTenant).toHaveBeenCalledWith('merchant_id', 'merchant-1');
    expect(data.campaigns).toEqual([]);
    expect(data.santaPresets).toHaveLength(6);
  });

  it('propagates a campaign query failure', async () => {
    const { supabase } = dashboardClient({ message: 'offline' });
    await expect(
      loadEmailCampaignDashboard(supabase, 'merchant-1')
    ).rejects.toThrow('Failed to load email campaigns');
  });
});
