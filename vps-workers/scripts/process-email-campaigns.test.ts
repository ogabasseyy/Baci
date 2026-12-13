// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../apps/web/src/lib/aws-ses/process-email-campaign-queue', () => ({
  processEmailCampaignQueue: vi.fn(),
}));

import { runProcessEmailCampaignsCli } from './process-email-campaigns';

describe('process-email-campaigns CLI', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.AWS_SES_ACCESS_KEY_ID = 'AKIAEXAMPLE123456789';
    process.env.AWS_SES_SECRET_ACCESS_KEY = 'secret-example-key-1234567890';
    process.env.AWS_SES_REGION = 'eu-west-1';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it('returns exit code 0 when queued campaigns succeed and passes validated campaignId', async () => {
    const logSpy = vi
      .spyOn(console, 'log')
      .mockImplementation(() => undefined);
    const processQueue = vi.fn(async () => [
      {
        campaignId: '6b5cb8a4-5575-456c-b936-8cdfae30db74',
        merchantId: 'merchant-1',
        status: 'sent' as const,
        sent: 10,
        failed: 0,
        remainingEligible: 0,
        batchesRun: 1,
      },
    ]);

    const exitCode = await runProcessEmailCampaignsCli({
      env: {
        EMAIL_CAMPAIGN_TRIGGER_ID: '6b5cb8a4-5575-456c-b936-8cdfae30db74',
      },
      supabase: {} as SupabaseClient,
      processQueue,
    });

    expect(exitCode).toBe(0);
    expect(processQueue).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        campaignId: '6b5cb8a4-5575-456c-b936-8cdfae30db74',
      })
    );
    expect(logSpy).toHaveBeenCalledOnce();
  });

  it('returns exit code 1 when any campaign reports failures', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const processQueue = vi.fn(async () => [
      {
        campaignId: '6b5cb8a4-5575-456c-b936-8cdfae30db74',
        merchantId: 'merchant-1',
        status: 'failed' as const,
        sent: 2,
        failed: 1,
        remainingEligible: 0,
        batchesRun: 1,
      },
    ]);

    const exitCode = await runProcessEmailCampaignsCli({
      env: {},
      supabase: {} as SupabaseClient,
      processQueue,
    });

    expect(exitCode).toBe(1);
  });

  it('rejects invalid trigger UUIDs and missing AWS SES credentials', async () => {
    await expect(
      runProcessEmailCampaignsCli({
        env: { EMAIL_CAMPAIGN_TRIGGER_ID: 'not-a-uuid' },
        supabase: {} as SupabaseClient,
      })
    ).rejects.toThrow('EMAIL_CAMPAIGN_TRIGGER_ID must be a valid UUID');

    delete process.env.AWS_SES_ACCESS_KEY_ID;
    await expect(
      runProcessEmailCampaignsCli({
        env: {},
        supabase: {} as SupabaseClient,
      })
    ).rejects.toThrow('AWS SES is not configured');
  });
});
