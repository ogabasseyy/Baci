import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import {
  claimCampaignDelivery,
  fetchAllProcessedRecipientEmails,
  getRemainingQuota,
  markCampaignDeliverySendStarted,
  persistCampaignSummary,
  recordCampaignDeliveryOutcome,
  reevaluateCampaignReputation,
} from './campaign-delivery-store';
import type { EmailTenantRow } from './campaign-tenant';

const tenantFixture: EmailTenantRow = {
  id: 'tenant-1',
  merchant_id: 'merchant-1',
  aws_tenant_name: 'baci-ogabassey-123456',
  aws_configuration_set: 'baci-marketing',
  sending_domain: 'ogabassey.com',
  from_email: 'newsletter@ogabassey.com',
  from_name: 'Ogabassey',
  reply_to_email: 'support@ogabassey.com',
  verification_status: 'verified',
  reputation_status: 'healthy',
  reputation_pause_reason: null,
  plan_contact_limit: 2500,
  monthly_send_limit: 25000,
  daily_warmup_limit: 200,
};

describe('campaign-delivery-store', () => {
  it('fails closed when a quota count query returns an error', async () => {
    const supabase = {
      from: () => ({
        select: () => ({
          eq: () => ({
            not: () => ({
              gte: async () => ({ count: null, error: { message: 'db down' } }),
            }),
          }),
        }),
      }),
    } as unknown as SupabaseClient;

    await expect(
      getRemainingQuota(supabase, 'merchant-1', tenantFixture)
    ).rejects.toThrow(/Failed to verify sending quota/);
  });

  it('paginates delivery history and excludes pending/failed from alreadyProcessed', async () => {
    const rows = [
      ...Array.from({ length: 1005 }, (_, i) => ({
        recipient_email: `sent${i}@example.com`,
        status: 'sent',
      })),
      { recipient_email: 'inflight@example.com', status: 'processing' },
      { recipient_email: 'retry@example.com', status: 'failed' },
    ];
    const supabase = {
      from: () => {
        const chain = {
          select: () => chain,
          eq: () => chain,
          order: () => chain,
          range: async (from: number, to: number) => ({
            data: rows.slice(from, to + 1),
            error: null,
          }),
        };
        return chain;
      },
    } as unknown as SupabaseClient;

    const processed = await fetchAllProcessedRecipientEmails(
      supabase,
      'camp-1'
    );
    expect(processed.size).toBe(1006);
    expect(processed.has('inflight@example.com')).toBe(true);
    expect(processed.has('retry@example.com')).toBe(false);
  });

  it('returns the claim token only to the worker that wins the claim', async () => {
    const single = vi
      .fn()
      .mockResolvedValueOnce({
        data: { outcome: 'claimed', claimed: true, claim_token: 'claim-1' },
        error: null,
      })
      .mockResolvedValueOnce({
        data: {
          outcome: 'already_processed',
          claimed: false,
          claim_token: null,
        },
        error: null,
      });
    const supabase = { rpc: () => ({ single }) } as unknown as SupabaseClient;
    const params = {
      campaignId: 'camp-1',
      merchantId: 'merchant-1',
      recipientEmail: 'a@example.com',
    };

    await expect(claimCampaignDelivery(supabase, params)).resolves.toEqual({
      claimed: true,
      outcome: 'claimed',
      claimToken: 'claim-1',
    });
    await expect(claimCampaignDelivery(supabase, params)).resolves.toEqual({
      claimed: false,
      outcome: 'already_processed',
      claimToken: null,
    });
  });

  it('uses the database send start time and returns null when the lease is lost', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({
        data: '2026-12-11T12:00:00.123456Z',
        error: null,
      })
      .mockResolvedValueOnce({ data: null, error: null });
    const supabase = { rpc } as unknown as SupabaseClient;
    const params = {
      campaignId: 'camp-1',
      merchantId: 'merchant-1',
      recipientEmail: 'a@example.com',
      claimToken: 'claim-1',
    };
    await expect(
      markCampaignDeliverySendStarted(supabase, params)
    ).resolves.toBe('2026-12-11T12:00:00.123456Z');
    expect(rpc).toHaveBeenCalledWith('email_worker_start_delivery', {
      p_campaign_id: 'camp-1',
      p_merchant_id: 'merchant-1',
      p_recipient_email: 'a@example.com',
      p_claim_token: 'claim-1',
    });
    await expect(
      markCampaignDeliverySendStarted(supabase, params)
    ).resolves.toBeNull();
  });

  it('uses the atomic quota-reservation RPC', async () => {
    const rpcMock = vi.fn().mockReturnValue({
      single: async () => ({
        data: { outcome: 'quota_reached', claimed: false },
        error: null,
      }),
    });
    const supabase = { rpc: rpcMock } as unknown as SupabaseClient;

    const res = await claimCampaignDelivery(supabase, {
      campaignId: 'camp-1',
      merchantId: 'merchant-1',
      recipientEmail: 'a@example.com',
      recipientName: 'Ada',
    });

    expect(rpcMock).toHaveBeenCalledWith(
      'claim_email_campaign_delivery_with_quota',
      {
        p_campaign_id: 'camp-1',
        p_merchant_id: 'merchant-1',
        p_recipient_email: 'a@example.com',
        p_recipient_name: 'Ada',
      }
    );
    expect(res).toEqual({
      claimed: false,
      outcome: 'quota_reached',
      claimToken: null,
    });
  });

  it('throws on delivery outcome update error and reevaluates reputation thresholds', async () => {
    const failingSupabase = {
      from: () => ({
        update: () => {
          const chain = {
            eq: () => chain,
            select: () => chain,
            maybeSingle: async () => ({ error: { message: 'write failed' } }),
          };
          return chain;
        },
      }),
    } as unknown as SupabaseClient;

    await expect(
      recordCampaignDeliveryOutcome(failingSupabase, {
        campaignId: 'camp-1',
        merchantId: 'merchant-1',
        recipientEmail: 'a@example.com',
        status: 'sent',
        sentAt: '2026-12-11T12:00:00Z',
        messageId: 'ses-1',
      })
    ).rejects.toThrow(/Failed to persist delivery outcome/);

    const pausedUpdates: unknown[] = [];
    const statsSupabase = {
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

    const paused = await reevaluateCampaignReputation(
      statsSupabase,
      'camp-1',
      'tenant-1'
    );
    expect(paused).toBe(true);
    expect(pausedUpdates[0]).toMatchObject({ reputation_status: 'paused' });
  });

  it('reconciles persisted delivery count and throws if campaign summary update fails', async () => {
    const summaryUpdates: unknown[] = [];
    const okSupabase = {
      from: () => ({
        update: (values: unknown) => ({
          eq: () => ({
            select: () => ({
              maybeSingle: async () => {
                summaryUpdates.push(values);
                return {
                  data: { sent_count: 42, status: 'sent' },
                  error: null,
                };
              },
            }),
          }),
        }),
      }),
    } as unknown as SupabaseClient;

    const result = await persistCampaignSummary(okSupabase, {
      campaignId: 'camp-1',
      tenantId: 'tenant-1',
      status: 'sent',
      totalRecipients: 42,
    });
    expect(result).toEqual({ sentCount: 42, status: 'sent' });
    expect(summaryUpdates[0]).toMatchObject({ sent_count: 0, status: 'sent' });

    const failingSummarySupabase = {
      from: () => ({
        update: () => ({
          eq: () => ({
            select: () => ({
              maybeSingle: async () => ({
                error: { message: 'write timeout' },
              }),
            }),
          }),
        }),
      }),
    } as unknown as SupabaseClient;

    await expect(
      persistCampaignSummary(failingSummarySupabase, {
        campaignId: 'camp-1',
        tenantId: 'tenant-1',
        status: 'sent',
        totalRecipients: 42,
      })
    ).rejects.toThrow('Failed to persist campaign summary: write timeout');
  });
});
