import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AwsSesConfig } from '@/lib/aws-ses/config';

const sendSesEmailMock = vi.fn();

vi.mock('./client', () => ({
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

  const makePaged = <T>(rows: T[]) => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      gte: () => chain,
      or: () => chain,
      order: () => chain,
      range: async (from: number, to: number) => ({
        data: rows.slice(from, to + 1),
        error: null,
      }),
      limit: async () => ({ data: rows, error: null }),
    };
    return chain;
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
              maybeSingle: async () => ({
                data: {
                  sent_count: 1,
                  bounce_count: 0,
                  permanent_bounce_count: 0,
                  complaint_count: 0,
                },
                error: null,
              }),
            }),
          }),
          update: (values: { status: string }) => ({
            eq: () => ({
              select: () => ({
                maybeSingle: async () => {
                  campaignUpdates.push(values);
                  return {
                    data: { sent_count: 1, status: values.status },
                    error: null,
                  };
                },
              }),
            }),
          }),
        };
      }
      if (table === 'merchant_email_domains') {
        const chain = {
          select: () => chain,
          eq: () => chain,
          maybeSingle: async () => ({
            data: {
              domain: 'ogabassey.com',
              merchants: {
                plan_tier: 'pro',
                plan_expires_at: null,
                premium_features: ['custom_email_domain'],
              },
            },
            error: null,
          }),
        };
        return chain;
      }
      if (table === 'domains') {
        const chain = {
          select: () => chain,
          eq: () => chain,
          in: () => chain,
          limit: async () => ({ data: [{ id: 'dom-1' }], error: null }),
        };
        return chain;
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
        return makePaged([
          {
            customer_email: 'buyer1@example.com',
            customer_name: options?.recipientName ?? 'Ada',
          },
          { customer_email: 'suppressed@example.com', customer_name: 'Sup' },
        ]);
      }
      if (table === 'email_suppressions') {
        const suppressed = [{ email: 'suppressed@example.com' }];
        const chain = {
          select: () => chain,
          eq: (_col: string, val: string) => {
            const inner = {
              or: () => ({
                limit: async () => ({
                  data: val === 'suppressed@example.com' ? suppressed : [],
                  error: null,
                }),
              }),
            };
            return inner;
          },
          or: () => chain,
          order: () => chain,
          range: async (from: number, to: number) => ({
            data: suppressed.slice(from, to + 1),
            error: null,
          }),
        };
        return chain;
      }
      if (table === 'newsletter_subscribers') {
        return makePaged([]);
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
                  not: () => ({
                    gte: async () => ({
                      count: options?.deliveriesCount ?? 0,
                      error: null,
                    }),
                  }),
                }),
              };
            }
            return makePaged([]);
          },
          insert: async () => ({ error: null }),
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
    expect(result).toMatchObject({ mode: 'test', sent: 1, status: 'draft' });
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

  it('filters suppressed recipients, claims atomically, sends with unsubscribe, and updates stats', async () => {
    const { supabase, deliveryUpserts, campaignUpdates } =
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
    expect(deliveryUpserts).toHaveLength(1);
    expect(campaignUpdates[0]).toMatchObject({
      status: 'sent',
      sent_count: 0,
      total_recipients: 1,
    });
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
