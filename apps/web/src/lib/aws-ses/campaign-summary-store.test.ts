import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import {
  persistCampaignSummary,
  reevaluateCampaignReputation,
} from './campaign-summary-store';

describe('campaign-summary-store', () => {
  it('reevaluates reputation thresholds and throws if persisting the pause fails', async () => {
    const pausedUpdates: unknown[] = [];
    const okSupabase = {
      from: (table: string) => {
        if (table === 'email_campaigns') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    sent_count: 50,
                    bounce_count: 3,
                    permanent_bounce_count: 3,
                    complaint_count: 0,
                  },
                  error: null,
                }),
              }),
            }),
          };
        }
        return {
          update: (values: unknown) => ({
            eq: async () => {
              pausedUpdates.push(values);
              return { error: null };
            },
          }),
        };
      },
    } as unknown as SupabaseClient;

    expect(
      await reevaluateCampaignReputation(okSupabase, 'camp-1', 'tenant-1')
    ).toBe(true);
    expect(pausedUpdates[0]).toMatchObject({ reputation_status: 'paused' });

    const failingPauseSupabase = {
      from: (table: string) => {
        if (table === 'email_campaigns') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    sent_count: 50,
                    bounce_count: 4,
                    permanent_bounce_count: 4,
                    complaint_count: 0,
                  },
                  error: null,
                }),
              }),
            }),
          };
        }
        return {
          update: () => ({
            eq: async () => ({ error: { message: 'tenant write failed' } }),
          }),
        };
      },
    } as unknown as SupabaseClient;

    await expect(
      reevaluateCampaignReputation(failingPauseSupabase, 'camp-1', 'tenant-1')
    ).rejects.toThrow(
      'Failed to persist tenant reputation pause: tenant write failed'
    );
  });

  it('reconciles persisted delivery count and throws on summary write error', async () => {
    const summaryUpdates: unknown[] = [];
    const okSupabase = {
      from: (table: string) => {
        if (table === 'email_campaign_deliveries') {
          return {
            select: () => ({
              eq: () => ({
                in: async () => ({ count: 42, error: null }),
              }),
            }),
          };
        }
        return {
          update: (values: unknown) => ({
            eq: async () => {
              summaryUpdates.push(values);
              return { error: null };
            },
          }),
        };
      },
    } as unknown as SupabaseClient;

    const result = await persistCampaignSummary(okSupabase, {
      campaignId: 'camp-1',
      tenantId: 'tenant-1',
      status: 'sent',
      totalRecipients: 42,
      fallbackSentCount: 10,
    });
    expect(result).toEqual({ sentCount: 42 });
    expect(summaryUpdates[0]).toMatchObject({ sent_count: 42, status: 'sent' });

    const failingSummarySupabase = {
      from: (table: string) => {
        if (table === 'email_campaign_deliveries') {
          return {
            select: () => ({
              eq: () => ({
                in: async () => ({ count: 42, error: null }),
              }),
            }),
          };
        }
        return {
          update: () => ({
            eq: async () => ({ error: { message: 'write timeout' } }),
          }),
        };
      },
    } as unknown as SupabaseClient;

    await expect(
      persistCampaignSummary(failingSummarySupabase, {
        campaignId: 'camp-1',
        tenantId: 'tenant-1',
        status: 'sent',
        totalRecipients: 42,
        fallbackSentCount: 42,
      })
    ).rejects.toThrow('Failed to persist campaign summary: write timeout');
  });
});
