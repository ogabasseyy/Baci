import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import {
  claimCampaignDelivery,
  fetchAllProcessedRecipientEmails,
  getRemainingQuota,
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

  it('atomically claims a delivery row and skips if another worker already holds it', async () => {
    const insertMock = vi
      .fn()
      .mockResolvedValueOnce({ error: null })
      .mockResolvedValueOnce({
        error: { code: '23505', message: 'duplicate' },
      });
    const maybeSingleMock = vi.fn().mockResolvedValueOnce({
      data: null,
      error: null,
    });
    const supabase = {
      from: () => ({
        insert: insertMock,
        update: () => {
          const chain = {
            eq: () => chain,
            in: () => chain,
            select: () => ({ maybeSingle: maybeSingleMock }),
          };
          return chain;
        },
      }),
    } as unknown as SupabaseClient;

    const first = await claimCampaignDelivery(supabase, {
      campaignId: 'camp-1',
      merchantId: 'merchant-1',
      recipientEmail: 'a@example.com',
      now: '2026-12-11T12:00:00Z',
    });
    const second = await claimCampaignDelivery(supabase, {
      campaignId: 'camp-1',
      merchantId: 'merchant-1',
      recipientEmail: 'a@example.com',
      now: '2026-12-11T12:00:00Z',
    });

    expect(first).toBe(true);
    expect(second).toBe(false);
  });
});
