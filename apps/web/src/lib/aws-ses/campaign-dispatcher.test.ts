import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AwsSesConfig } from '@/env';

const sendSesEmailMock = vi.fn();

vi.mock('./client', () => ({
  sendSesEmail: (...args: unknown[]) => sendSesEmailMock(...args),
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

function createDispatcherSupabaseMock(options?: {
  reputationStatus?: 'healthy' | 'paused';
  deliveriesCount?: number;
  subject?: string;
  htmlBody?: string;
  textBody?: string;
  recipientName?: string;
}) {
  const campaignUpdates: unknown[] = [];
  const deliveryUpserts: unknown[] = [];

  const campaign = {
    id: 'camp-1',
    merchant_id: 'merchant-1',
    tenant_id: 'tenant-1',
    name: 'Santa Launch',
    template_key: 'santa-2026-launch',
    subject: options?.subject ?? 'Santa is LIVE!',
    preview_text: 'Preview',
    html_body: options?.htmlBody ?? '<p>Santa</p>',
    text_body: options?.textBody ?? 'Santa',
    segment: 'recent_buyers_2026',
    status: 'draft',
    total_recipients: 0,
    sent_count: 0,
    delivered_count: 0,
    bounce_count: 0,
    complaint_count: 0,
    unsubscribe_count: 0,
    created_at: '2026-12-08T10:00:00Z',
  };

  const tenant = {
    id: 'tenant-1',
    merchant_id: 'merchant-1',
    aws_tenant_name: 'baci-ogabassey-mercha',
    aws_configuration_set: 'baci-marketing',
    sending_domain: 'ogabassey.com',
    from_email: 'newsletter@ogabassey.com',
    from_name: 'Ogabassey',
    reply_to_email: 'support@ogabassey.com',
    verification_status: 'verified',
    reputation_status: options?.reputationStatus ?? 'healthy',
    reputation_pause_reason:
      options?.reputationStatus === 'paused' ? 'Bounce rate exceeded 5%' : null,
    plan_contact_limit: 2500,
    monthly_send_limit: 25000,
    daily_warmup_limit: 200,
  };

  const supabase = {
    from: vi.fn((table: string) => {
      if (table === 'email_campaigns') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: campaign, error: null }),
              }),
            }),
          }),
          update: (values: unknown) => ({
            eq: async () => {
              campaignUpdates.push(values);
              return { error: null };
            },
          }),
        };
      }
      if (table === 'email_tenants') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: tenant, error: null }),
            }),
          }),
        };
      }
      if (table === 'orders') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                gte: () => ({
                  order: () => ({
                    limit: async () => ({
                      data: [
                        {
                          customer_email: 'buyer1@example.com',
                          customer_name: options?.recipientName ?? 'Ada',
                        },
                        {
                          customer_email: 'suppressed@example.com',
                          customer_name: 'Suppressed',
                        },
                      ],
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
          }),
        };
      }
      if (table === 'email_suppressions') {
        return {
          select: () => ({
            or: async () => ({
              data: [{ email: 'suppressed@example.com' }],
              error: null,
            }),
          }),
        };
      }
      if (table === 'email_campaign_deliveries') {
        return {
          select: (
            _cols: string,
            opts?: { count?: string; head?: boolean }
          ) => {
            if (opts?.head) {
              return {
                eq: () => ({
                  in: () => ({
                    gte: async () => ({
                      count: options?.deliveriesCount ?? 0,
                      error: null,
                    }),
                  }),
                }),
              };
            }
            return {
              eq: async () => ({ data: [], error: null }),
            };
          },
          upsert: async (row: unknown) => {
            deliveryUpserts.push(row);
            return { error: null };
          },
        };
      }
      throw new Error(`Unexpected table ${table}`);
    }),
  } as unknown as SupabaseClient;

  return { supabase, campaignUpdates, deliveryUpserts };
}

describe('dispatchEmailCampaign', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sendSesEmailMock.mockResolvedValue({ messageId: 'ses-msg-999' });
  });

  it('sends a single [TEST] email without mutating campaign deliveries', async () => {
    const { supabase, deliveryUpserts, campaignUpdates } =
      createDispatcherSupabaseMock();

    const result = await dispatchEmailCampaign({
      campaignId: 'camp-1',
      merchantId: 'merchant-1',
      supabase,
      testEmail: 'boss@ogabassey.com',
      config: sesConfig,
    });

    expect(result).toEqual({
      mode: 'test',
      campaignId: 'camp-1',
      attempted: 1,
      sent: 1,
      failed: 0,
      remainingEligible: 0,
      status: 'draft',
    });
    expect(sendSesEmailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'boss@ogabassey.com',
        subject: '[TEST] Santa is LIVE!',
        tenantName: 'baci-ogabassey-mercha',
      })
    );
    expect(deliveryUpserts).toHaveLength(0);
    expect(campaignUpdates).toHaveLength(0);
  });

  it('filters suppressed recipients, sends eligible batch with one-click unsubscribe, and updates stats', async () => {
    const { supabase, deliveryUpserts, campaignUpdates } =
      createDispatcherSupabaseMock();

    const result = await dispatchEmailCampaign({
      campaignId: 'camp-1',
      merchantId: 'merchant-1',
      supabase,
      config: sesConfig,
    });

    expect(result).toEqual({
      mode: 'batch',
      campaignId: 'camp-1',
      attempted: 1,
      sent: 1,
      failed: 0,
      remainingEligible: 0,
      status: 'sent',
    });
    expect(sendSesEmailMock).toHaveBeenCalledTimes(1);
    expect(sendSesEmailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'buyer1@example.com',
        listUnsubscribeUrl: expect.stringContaining(
          '/api/webhooks/email-unsubscribe?token='
        ),
      })
    );
    expect(deliveryUpserts).toHaveLength(1);
    expect(campaignUpdates[0]).toMatchObject({
      status: 'sent',
      sent_count: 1,
      total_recipients: 1,
    });
  });

  it('blocks sending when the tenant reputation is paused', async () => {
    const { supabase } = createDispatcherSupabaseMock({
      reputationStatus: 'paused',
    });

    await expect(
      dispatchEmailCampaign({
        campaignId: 'camp-1',
        merchantId: 'merchant-1',
        supabase,
        config: sesConfig,
      })
    ).rejects.toThrow('Bounce rate exceeded 5%');
    expect(sendSesEmailMock).not.toHaveBeenCalled();
  });

  it('returns quotaReached instead of throwing when returnOnQuotaReached is true', async () => {
    const { supabase } = createDispatcherSupabaseMock({
      deliveriesCount: 200,
    });

    const result = await dispatchEmailCampaign({
      campaignId: 'camp-1',
      merchantId: 'merchant-1',
      supabase,
      returnOnQuotaReached: true,
      config: sesConfig,
    });

    expect(result).toEqual({
      mode: 'batch',
      campaignId: 'camp-1',
      attempted: 0,
      sent: 0,
      failed: 0,
      remainingEligible: 1,
      status: 'sending',
      quotaReached: true,
    });
    expect(sendSesEmailMock).not.toHaveBeenCalled();
  });

  it('queues campaign for background worker without sending inline', async () => {
    const { supabase, campaignUpdates } = createDispatcherSupabaseMock();

    const result = await queueEmailCampaignForWorker({
      campaignId: 'camp-1',
      merchantId: 'merchant-1',
      supabase,
      config: sesConfig,
    });

    expect(result).toEqual({
      mode: 'queued',
      campaignId: 'camp-1',
      attempted: 0,
      sent: 0,
      failed: 0,
      remainingEligible: 1,
      status: 'sending',
    });
    expect(sendSesEmailMock).not.toHaveBeenCalled();
    expect(campaignUpdates[0]).toMatchObject({
      status: 'sending',
      total_recipients: 1,
    });
  });

  it('interpolates merge fields with HTML escaping and per-recipient unsubscribe links in test and batch sends', async () => {
    const templateProps = {
      subject: '{{first_name}}, Santa is LIVE at {{store_name}}',
      htmlBody:
        '<p>Hi {{first_name}}</p><a href="{{unsubscribe_url}}">Unsubscribe</a>',
      textBody: 'Hi {{first_name}} — Unsubscribe: {{unsubscribe_url}}',
      recipientName: '<b>Ada</b> Obi',
    };

    const testMock = createDispatcherSupabaseMock(templateProps);
    await dispatchEmailCampaign({
      campaignId: 'camp-1',
      merchantId: 'merchant-1',
      supabase: testMock.supabase,
      testEmail: 'boss@ogabassey.com',
      config: sesConfig,
    });

    expect(sendSesEmailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: '[TEST] there, Santa is LIVE at Ogabassey',
        html: expect.stringContaining(
          '<p>Hi there</p><a href="https://usebaci.com/api/webhooks/email-unsubscribe?token='
        ),
        text: expect.stringContaining(
          'Hi there — Unsubscribe: https://usebaci.com/api/webhooks/email-unsubscribe?token='
        ),
      })
    );

    vi.clearAllMocks();
    sendSesEmailMock.mockResolvedValue({ messageId: 'ses-msg-999' });

    const batchMock = createDispatcherSupabaseMock(templateProps);
    await dispatchEmailCampaign({
      campaignId: 'camp-1',
      merchantId: 'merchant-1',
      supabase: batchMock.supabase,
      config: sesConfig,
    });

    expect(sendSesEmailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'buyer1@example.com',
        subject: '<b>Ada</b>, Santa is LIVE at Ogabassey',
        html: expect.stringContaining(
          '<p>Hi &lt;b&gt;Ada&lt;/b&gt;</p><a href="https://usebaci.com/api/webhooks/email-unsubscribe?token='
        ),
        text: expect.stringContaining('Hi <b>Ada</b> — Unsubscribe:'),
      })
    );
  });
});
