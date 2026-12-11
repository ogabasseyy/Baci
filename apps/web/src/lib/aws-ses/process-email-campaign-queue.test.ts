import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AwsSesConfig } from '@/lib/aws-ses/config';

const dispatchEmailCampaignMock = vi.fn();
const reevaluateCampaignReputationMock = vi.fn();
vi.mock('./campaign-summary-store', () => ({
  reevaluateCampaignReputation: (...args: unknown[]) =>
    reevaluateCampaignReputationMock(...args),
}));
vi.mock('./campaign-dispatcher', () => ({
  dispatchEmailCampaign: (...args: unknown[]) =>
    dispatchEmailCampaignMock(...args),
}));

import { processEmailCampaignQueue } from './process-email-campaign-queue';

const sesConfig: AwsSesConfig = {
  region: 'eu-west-1',
  accessKeyId: 'AKIAEXAMPLE',
  secretAccessKey: 'secret-key',
  configurationSet: 'baci-marketing',
  unsubscribeSecret: 'unsub-secret-32-chars-minimum-1234',
  configured: true,
};

interface CandidateRow {
  id: string;
  merchant_id: string;
  status: 'scheduled' | 'sending';
  scheduled_at: string | null;
}

function createQueueSupabaseMock(
  candidates: CandidateRow[],
  failedSummary?: { status: 'failed'; sent_count: number; tenant_id: string }
) {
  const campaignUpdates: Array<{ values: unknown; id: string }> = [];
  const queryBuilder = Object.assign(
    Promise.resolve({ data: candidates, error: null }),
    {
      in: () => queryBuilder,
      order: () => queryBuilder,
      eq: () => Promise.resolve({ data: candidates, error: null }),
    }
  );

  const supabase = {
    from: vi.fn((table: string) => {
      if (table !== 'email_campaigns') {
        throw new Error(`Unexpected table ${table}`);
      }
      return {
        select: () => queryBuilder,
        update: (values: unknown) => ({
          eq: (_col: string, id: string) => {
            campaignUpdates.push({ values, id });
            return Object.assign(Promise.resolve({ error: null }), {
              select: () => ({
                maybeSingle: async () => ({
                  data: failedSummary ?? null,
                  error: null,
                }),
              }),
            });
          },
        }),
      };
    }),
  } as unknown as SupabaseClient;

  return { supabase, campaignUpdates };
}

describe('processEmailCampaignQueue', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('processes sending campaigns across bounded batches until completion', async () => {
    const { supabase } = createQueueSupabaseMock([
      {
        id: 'camp-1',
        merchant_id: 'merchant-1',
        status: 'sending',
        scheduled_at: null,
      },
    ]);

    dispatchEmailCampaignMock
      .mockResolvedValueOnce({
        mode: 'batch',
        campaignId: 'camp-1',
        attempted: 200,
        sent: 200,
        failed: 0,
        remainingEligible: 50,
        status: 'sending',
      })
      .mockResolvedValueOnce({
        mode: 'batch',
        campaignId: 'camp-1',
        attempted: 50,
        sent: 50,
        failed: 0,
        remainingEligible: 0,
        status: 'sent',
      });

    const results = await processEmailCampaignQueue(supabase, {
      batchSize: 200,
      paceDelayMs: 100,
      maxBatchesPerRun: 5,
      config: sesConfig,
    });

    expect(results).toEqual([
      {
        campaignId: 'camp-1',
        merchantId: 'merchant-1',
        status: 'sent',
        sent: 250,
        failed: 0,
        remainingEligible: 0,
        quotaReached: false,
      },
    ]);
    expect(dispatchEmailCampaignMock).toHaveBeenCalledTimes(2);
    expect(dispatchEmailCampaignMock).toHaveBeenCalledWith(
      expect.objectContaining({
        batchLimit: 200,
        paceDelayMs: 100,
        returnOnQuotaReached: true,
      })
    );
  });

  it('skips future scheduled campaigns and stops gracefully when warm-up quota is reached', async () => {
    const now = new Date('2026-12-08T12:00:00Z');
    const { supabase } = createQueueSupabaseMock([
      {
        id: 'camp-future',
        merchant_id: 'merchant-1',
        status: 'scheduled',
        scheduled_at: '2026-12-10T12:00:00Z',
      },
      {
        id: 'camp-active',
        merchant_id: 'merchant-2',
        status: 'sending',
        scheduled_at: null,
      },
    ]);

    dispatchEmailCampaignMock.mockResolvedValueOnce({
      mode: 'batch',
      campaignId: 'camp-active',
      attempted: 0,
      sent: 0,
      failed: 0,
      remainingEligible: 400,
      status: 'sending',
      quotaReached: true,
    });

    const results = await processEmailCampaignQueue(supabase, {
      now,
      config: sesConfig,
    });

    expect(results).toEqual([
      {
        campaignId: 'camp-future',
        merchantId: 'merchant-1',
        status: 'skipped_future',
        sent: 0,
        failed: 0,
        remainingEligible: 0,
        quotaReached: false,
      },
      {
        campaignId: 'camp-active',
        merchantId: 'merchant-2',
        status: 'sending',
        sent: 0,
        failed: 0,
        remainingEligible: 400,
        quotaReached: true,
      },
    ]);
    expect(dispatchEmailCampaignMock).toHaveBeenCalledTimes(1);
  });

  it('marks a campaign paused instead of crashing when a tenant is paused mid-flight', async () => {
    const { supabase, campaignUpdates } = createQueueSupabaseMock([
      {
        id: 'camp-paused',
        merchant_id: 'merchant-1',
        status: 'sending',
        scheduled_at: null,
      },
    ]);

    dispatchEmailCampaignMock.mockRejectedValueOnce(
      new Error('Sending is paused due to bounce threshold')
    );

    const results = await processEmailCampaignQueue(supabase, {
      config: sesConfig,
    });
    expect(results).toEqual([
      {
        campaignId: 'camp-paused',
        merchantId: 'merchant-1',
        status: 'paused',
        sent: 0,
        failed: 0,
        remainingEligible: 0,
        quotaReached: false,
        pauseReason: 'Sending is paused due to bounce threshold',
      },
    ]);
    expect(campaignUpdates).toHaveLength(1);
    expect(campaignUpdates[0]).toMatchObject({
      id: 'camp-paused',
      values: expect.objectContaining({ status: 'paused' }),
    });
  });

  it('marks a failing merchant campaign failed and continues processing subsequent merchants', async () => {
    const errSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const { supabase, campaignUpdates } = createQueueSupabaseMock(
      [
        {
          id: 'camp-broken',
          merchant_id: 'merchant-1',
          status: 'scheduled',
          scheduled_at: null,
        },
        {
          id: 'camp-healthy',
          merchant_id: 'merchant-2',
          status: 'scheduled',
          scheduled_at: null,
        },
      ],
      { status: 'failed', sent_count: 56, tenant_id: 'tenant-1' }
    );

    dispatchEmailCampaignMock
      .mockRejectedValueOnce(new Error('SES delivery outcome is uncertain'))
      .mockResolvedValueOnce({
        mode: 'batch',
        campaignId: 'camp-healthy',
        attempted: 10,
        sent: 10,
        failed: 0,
        remainingEligible: 0,
        status: 'sent',
      });

    const results = await processEmailCampaignQueue(supabase, {
      config: sesConfig,
    });
    expect(results).toEqual([
      {
        campaignId: 'camp-broken',
        merchantId: 'merchant-1',
        status: 'failed',
        sent: 0,
        failed: 1,
        remainingEligible: 0,
        quotaReached: false,
        error: 'SES delivery outcome is uncertain',
      },
      {
        campaignId: 'camp-healthy',
        merchantId: 'merchant-2',
        status: 'sent',
        sent: 10,
        failed: 0,
        remainingEligible: 0,
        quotaReached: false,
      },
    ]);
    expect(campaignUpdates[0]).toMatchObject({
      id: 'camp-broken',
      values: expect.objectContaining({ status: 'failed', sent_count: 0 }),
    });
    expect(reevaluateCampaignReputationMock).toHaveBeenCalledExactlyOnceWith(
      supabase,
      'camp-broken',
      'tenant-1'
    );
    errSpy.mockRestore();
  });
});
