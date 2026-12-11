import { afterEach, describe, expect, it, vi } from 'vitest';
import { triggerEmailCampaignWorker } from './trigger-email-campaign-worker';

describe('triggerEmailCampaignWorker', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('returns not_configured when URL or secret is missing', async () => {
    vi.stubEnv('EMAIL_CAMPAIGN_WORKER_TRIGGER_URL', '');
    vi.stubEnv('EMAIL_CAMPAIGN_WORKER_TRIGGER_SECRET', '');
    const fetchSpy = vi.fn();

    const result = await triggerEmailCampaignWorker({
      campaignId: 'camp-1',
      merchantId: 'merchant-1',
      source: 'api',
      fetchFn: fetchSpy,
    });

    expect(result).toEqual({ triggered: false, reason: 'not_configured' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('posts a signed trigger payload and expects 202 Accepted', async () => {
    vi.stubEnv(
      'EMAIL_CAMPAIGN_WORKER_TRIGGER_URL',
      'https://worker.example.com/email-campaigns'
    );
    vi.stubEnv('EMAIL_CAMPAIGN_WORKER_TRIGGER_SECRET', 'super-secret');

    const fetchMock = vi.fn(async () => new Response(null, { status: 202 }));
    const result = await triggerEmailCampaignWorker({
      campaignId: 'camp-1',
      merchantId: 'merchant-1',
      source: 'api',
      fetchFn: fetchMock,
    });

    expect(result).toEqual({ triggered: true, status: 202 });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://worker.example.com/email-campaigns',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          authorization: 'Bearer super-secret',
          'content-type': 'application/json',
        }),
        body: JSON.stringify({
          campaignId: 'camp-1',
          merchantId: 'merchant-1',
          source: 'api',
        }),
      })
    );
  });

  it('throws when worker responds with a non-202 status', async () => {
    vi.stubEnv(
      'EMAIL_CAMPAIGN_WORKER_TRIGGER_URL',
      'https://worker.example.com/email-campaigns'
    );
    vi.stubEnv('EMAIL_CAMPAIGN_WORKER_TRIGGER_SECRET', 'super-secret');

    const fetchMock = vi.fn(
      async () =>
        new Response('unavailable', {
          status: 503,
          statusText: 'Service Unavailable',
        })
    );

    await expect(
      triggerEmailCampaignWorker({
        campaignId: 'camp-1',
        merchantId: 'merchant-1',
        source: 'api',
        fetchFn: fetchMock,
      })
    ).rejects.toThrow(/HTTP 503 Service Unavailable: unavailable/);
  });
});
