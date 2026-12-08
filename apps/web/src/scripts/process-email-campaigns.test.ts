import { beforeEach, describe, expect, it, vi } from 'vitest';

const processEmailCampaignQueueMock = vi.fn();
const createServiceClientMock = vi.fn();
const getAwsSesConfigMock = vi.fn();

vi.mock('@/env', () => ({
  getAwsSesConfig: () => getAwsSesConfigMock(),
  getEmailCampaignWorkerBatchSize: () => 200,
  getEmailCampaignWorkerPaceMs: () => 100,
  getEmailCampaignWorkerMaxBatches: () => 10,
}));

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => createServiceClientMock(),
}));

vi.mock('@/lib/aws-ses/process-email-campaign-queue', () => ({
  processEmailCampaignQueue: (...args: unknown[]) =>
    processEmailCampaignQueueMock(...args),
}));

import { runProcessEmailCampaignsCli } from './process-email-campaigns';

describe('runProcessEmailCampaignsCli', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createServiceClientMock.mockReturnValue({ mocked: true });
    getAwsSesConfigMock.mockReturnValue({
      region: 'eu-west-1',
      accessKeyId: 'AKIAEXAMPLE',
      secretAccessKey: 'secret',
      configured: true,
    });
  });

  it('sweeps queued campaigns and returns exit code 0 when no campaign fails', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    processEmailCampaignQueueMock.mockResolvedValue([
      {
        campaignId: 'camp-1',
        merchantId: 'merchant-1',
        status: 'sent',
        sent: 25,
        failed: 0,
        remainingEligible: 0,
        quotaReached: false,
      },
    ]);

    const exitCode = await runProcessEmailCampaignsCli({ env: {} });

    expect(exitCode).toBe(0);
    expect(processEmailCampaignQueueMock).toHaveBeenCalledWith(
      { mocked: true },
      expect.objectContaining({
        campaignId: undefined,
        batchSize: 200,
        paceDelayMs: 100,
        maxBatchesPerRun: 10,
      })
    );
  });

  it('passes validated EMAIL_CAMPAIGN_TRIGGER_ID and rejects malformed IDs', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    processEmailCampaignQueueMock.mockResolvedValue([]);

    await runProcessEmailCampaignsCli({
      env: {
        EMAIL_CAMPAIGN_TRIGGER_ID: '11111111-1111-4111-8111-111111111111',
      },
    });

    expect(processEmailCampaignQueueMock).toHaveBeenCalledWith(
      { mocked: true },
      expect.objectContaining({
        campaignId: '11111111-1111-4111-8111-111111111111',
      })
    );

    await expect(
      runProcessEmailCampaignsCli({
        env: { EMAIL_CAMPAIGN_TRIGGER_ID: 'not-a-uuid' },
      })
    ).rejects.toThrow(/valid UUID/i);
  });
});
