import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AwsSesConfig } from '@/lib/aws-ses/config';
import { createDispatcherSupabaseMock } from './campaign-dispatcher.test-support';

const sendSesEmailMock = vi.fn();

vi.mock('./client', async (load) => ({
  ...((await load()) as typeof import('./client')),
  sendSesEmail: (...args: unknown[]) => sendSesEmailMock(...args),
  createSesTenant: vi.fn().mockResolvedValue({ created: true }),
}));

import {
  dispatchEmailCampaign,
  queueEmailCampaignForWorker,
} from './campaign-dispatcher';

const sesConfig: AwsSesConfig = {
  region: 'eu-west-1',
  accessKeyId: 'AKIAEXAMPLE',
  secretAccessKey: 'secret-key',
  configurationSet: 'baci-marketing',
  unsubscribeSecret: 'unsub-secret-32-chars-minimum-1234',
  configured: true,
};

describe('dispatchEmailCampaign', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sendSesEmailMock.mockResolvedValue({ messageId: 'ses-msg-999' });
  });

  it('sends a single [TEST] email without mutating campaign deliveries', async () => {
    const { supabase, deliveryOutcomes, campaignUpdates } =
      createDispatcherSupabaseMock();
    const result = await dispatchEmailCampaign({
      campaignId: 'camp-1',
      merchantId: 'merchant-1',
      supabase,
      testEmail: 'boss@ogabassey.com',
      config: sesConfig,
    });
    expect(result).toMatchObject({ mode: 'test', sent: 1, status: 'draft' });
    expect(sendSesEmailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'boss@ogabassey.com',
        subject: '[TEST] Santa is LIVE!',
        tenantName: 'baci-merchant-1',
        configurationSetName: 'baci-marketing',
      })
    );
    expect(deliveryOutcomes).toHaveLength(0);
    expect(campaignUpdates).toHaveLength(0);
  });

  it('fails before SES when the server has no feedback configuration set', async () => {
    const { supabase } = createDispatcherSupabaseMock();
    await expect(
      dispatchEmailCampaign({
        campaignId: 'camp-1',
        merchantId: 'merchant-1',
        supabase,
        testEmail: 'tester@example.com',
        config: { ...sesConfig, configurationSet: undefined },
      })
    ).rejects.toThrow('AWS_SES_CONFIGURATION_SET');
    expect(sendSesEmailMock).not.toHaveBeenCalled();
  });

  it('refuses test sends without a durable quota reservation', async () => {
    const { supabase } = createDispatcherSupabaseMock({
      testQuotaReached: true,
    });
    await expect(
      dispatchEmailCampaign({
        campaignId: 'camp-1',
        merchantId: 'merchant-1',
        supabase,
        testEmail: 'tester@example.com',
        config: sesConfig,
      })
    ).rejects.toThrow(/limit reached/i);
    expect(sendSesEmailMock).not.toHaveBeenCalled();
  });

  it('filters suppressed recipients, claims atomically, sends with unsubscribe, and updates stats', async () => {
    const { supabase, deliveryOutcomes, campaignUpdates } =
      createDispatcherSupabaseMock();
    const result = await dispatchEmailCampaign({
      campaignId: 'camp-1',
      merchantId: 'merchant-1',
      supabase,
      config: sesConfig,
    });
    expect(result).toMatchObject({
      mode: 'batch',
      attempted: 1,
      sent: 1,
      status: 'sent',
    });
    expect(sendSesEmailMock).toHaveBeenCalledTimes(1);
    expect(deliveryOutcomes).toHaveLength(1);
    expect(campaignUpdates[0]).toMatchObject({
      status: 'sent',
      sent_count: 0,
      total_recipients: 1,
    });
  });

  it('never calls SES when another worker already started the claimed delivery', async () => {
    const { supabase } = createDispatcherSupabaseMock({ alreadyStarted: true });
    await dispatchEmailCampaign({
      campaignId: 'camp-1',
      merchantId: 'merchant-1',
      supabase,
      config: sesConfig,
    });
    expect(sendSesEmailMock).not.toHaveBeenCalled();
  });

  it('does not record a retryable failure when a send may already have reached SES', async () => {
    const { supabase, deliveryOutcomes } = createDispatcherSupabaseMock();
    sendSesEmailMock.mockRejectedValueOnce(new Error('connection closed'));
    await expect(
      dispatchEmailCampaign({
        campaignId: 'camp-1',
        merchantId: 'merchant-1',
        supabase,
        config: sesConfig,
      })
    ).rejects.toThrow('SES delivery outcome is uncertain');
    expect(deliveryOutcomes).toEqual([]);
  });

  it('blocks sending when tenant is paused or unsubscribe secret is missing', async () => {
    const paused = createDispatcherSupabaseMock({ reputationStatus: 'paused' });
    await expect(
      dispatchEmailCampaign({
        campaignId: 'camp-1',
        merchantId: 'merchant-1',
        supabase: paused.supabase,
        config: sesConfig,
      })
    ).rejects.toThrow('Bounce rate exceeded 5%');

    const healthy = createDispatcherSupabaseMock();
    await expect(
      queueEmailCampaignForWorker({
        campaignId: 'camp-1',
        merchantId: 'merchant-1',
        supabase: healthy.supabase,
        config: { ...sesConfig, unsubscribeSecret: undefined },
      })
    ).rejects.toThrow(/AWS_SES_UNSUBSCRIBE_SECRET/);
  });

  it('returns quotaReached when warm-up limit is reached and queues without inline send', async () => {
    const limited = createDispatcherSupabaseMock({ deliveriesCount: 200 });
    const quotaResult = await dispatchEmailCampaign({
      campaignId: 'camp-1',
      merchantId: 'merchant-1',
      supabase: limited.supabase,
      returnOnQuotaReached: true,
      config: sesConfig,
    });
    expect(quotaResult).toMatchObject({ quotaReached: true, sent: 0 });

    const queuedMock = createDispatcherSupabaseMock();
    const queued = await queueEmailCampaignForWorker({
      campaignId: 'camp-1',
      merchantId: 'merchant-1',
      supabase: queuedMock.supabase,
      config: sesConfig,
    });
    expect(queued).toMatchObject({
      mode: 'queued',
      remainingEligible: 1,
      status: 'sending',
    });
    expect(sendSesEmailMock).not.toHaveBeenCalled();
  });

  it('interpolates merge fields with HTML escaping and per-recipient unsubscribe links', async () => {
    const batchMock = createDispatcherSupabaseMock({
      subject: '{{first_name}}, Santa is LIVE at {{store_name}}',
      htmlBody:
        '<p>Hi {{first_name}}</p><a href="{{unsubscribe_url}}">Unsubscribe</a>',
      textBody: 'Hi {{first_name}} — Unsubscribe: {{unsubscribe_url}}',
      recipientName: '<b>Ada</b> Obi',
    });
    await dispatchEmailCampaign({
      campaignId: 'camp-1',
      merchantId: 'merchant-1',
      supabase: batchMock.supabase,
      config: sesConfig,
    });
    expect(sendSesEmailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: '<b>Ada</b>, Santa is LIVE at Ogabassey',
        html: expect.stringContaining(
          '<p>Hi &lt;b&gt;Ada&lt;/b&gt;</p><a href="https://usebaci.com/api/webhooks/email-unsubscribe?token='
        ),
        text: expect.stringContaining('Hi <b>Ada</b> — Unsubscribe:'),
      })
    );
  });
});
