import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import {
  buildUnsubscribeUrl,
  ensureMerchantEmailTenant,
  renderCampaignForRecipient,
} from './campaign-tenant';

describe('campaign-tenant helpers', () => {
  it('builds signed unsubscribe URLs and interpolates recipient merge fields', () => {
    const config = {
      region: 'eu-west-1',
      unsubscribeSecret: 'unsub-secret-32-chars-minimum-1234',
      configured: true,
    };
    const url = buildUnsubscribeUrl(config, {
      email: 'ada@example.com',
      merchantId: 'merchant-1',
      campaignId: 'camp-1',
    });
    expect(url).toContain('/api/webhooks/email-unsubscribe?token=');

    const { rendered } = renderCampaignForRecipient({
      config,
      campaign: {
        id: 'camp-1',
        subject: 'Hi {{first_name}}',
        html_body: '<p>{{first_name}}</p><a href="{{unsubscribe_url}}">U</a>',
        text_body: '{{first_name}} {{unsubscribe_url}}',
      },
      merchantId: 'merchant-1',
      storeName: 'Ogabassey',
      recipientEmail: 'ada@example.com',
      recipientName: 'Ada Obi',
    });
    expect(rendered.subject).toBe('Hi Ada');
    expect(rendered.html).toContain('/api/webhooks/email-unsubscribe?token=');
  });

  it('creates SES tenant and associates identity + configuration set before persisting email_tenants', async () => {
    const callOrder: string[] = [];
    const fetchImpl = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/v2/email/email-identities/')) {
          return new Response(
            JSON.stringify({ VerifiedForSendingStatus: true }),
            { status: 200 }
          );
        }
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<
          string,
          unknown
        >;
        if (url.endsWith('/v2/email/tenants')) {
          callOrder.push(`create:${String(body.TenantName)}`);
        } else if (url.endsWith('/v2/email/tenants/resources')) {
          callOrder.push(`associate:${String(body.ResourceArn)}`);
        }
        return new Response('{}', { status: 200 });
      }
    );

    const supabase = {
      from: (table: string) => {
        if (table === 'email_tenants') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: null, error: null }),
              }),
            }),
            insert: (values: Record<string, unknown>) => {
              callOrder.push(`insert:${String(values.aws_tenant_name)}`);
              return {
                select: () => ({
                  single: async () => ({
                    data: { id: 'tenant-1', ...values },
                    error: null,
                  }),
                }),
              };
            },
          };
        }
        if (table === 'merchants') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    business_name: 'Ogabassey',
                    slug: 'ogabassey',
                    email: 'hello@ogabassey.com',
                    support_email: null,
                  },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'merchant_email_domains') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    domain: 'ogabassey.com',
                    status: 'verified',
                    enabled: true,
                  },
                  error: null,
                }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    } as unknown as SupabaseClient;

    await ensureMerchantEmailTenant(
      supabase,
      '6b5cb8a4-5575-456c-b936-8cdfae30db74',
      {
        region: 'eu-west-1',
        accountId: '123456789012',
        accessKeyId: 'AKIAEXAMPLE123456789',
        secretAccessKey: 'secret-example-key-1234567890',
        configurationSet: 'baci-marketing-events',
        configured: true,
      },
      fetchImpl
    );

    expect(callOrder).toEqual([
      'create:baci-6b5cb8a4-5575-456c-b936-8cdfae30db74',
      'associate:arn:aws:ses:eu-west-1:123456789012:identity/ogabassey.com',
      'associate:arn:aws:ses:eu-west-1:123456789012:identity/usebaci.com',
      'associate:arn:aws:ses:eu-west-1:123456789012:configuration-set/baci-marketing-events',
      'insert:baci-6b5cb8a4-5575-456c-b936-8cdfae30db74',
    ]);
  });

  it('falls back to platform domain when custom domain is not verified in AWS SES', async () => {
    const associatedResources: string[] = [];
    const fetchImpl = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/v2/email/email-identities/')) {
          return new Response(JSON.stringify({ message: 'Not found' }), {
            status: 404,
            headers: { 'x-amzn-errortype': 'NotFoundException' },
          });
        }
        if (url.endsWith('/v2/email/tenants/resources')) {
          const body = JSON.parse(String(init?.body ?? '{}')) as Record<
            string,
            unknown
          >;
          associatedResources.push(String(body.ResourceArn));
        }
        return new Response('{}', { status: 200 });
      }
    );

    let insertedTenant: Record<string, unknown> | null = null;
    const supabase = {
      from: (table: string) => {
        if (table === 'email_tenants') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: null, error: null }),
              }),
            }),
            insert: (values: Record<string, unknown>) => {
              insertedTenant = values;
              return {
                select: () => ({
                  single: async () => ({
                    data: { id: 'tenant-2', ...values },
                    error: null,
                  }),
                }),
              };
            },
          };
        }
        if (table === 'merchants') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { business_name: 'Shop', slug: 'shop' },
                  error: null,
                }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  domain: 'unverified-in-ses.com',
                  status: 'verified',
                  enabled: true,
                },
                error: null,
              }),
            }),
          }),
        };
      },
    } as unknown as SupabaseClient;

    await ensureMerchantEmailTenant(
      supabase,
      '6b5cb8a4-5575-456c-b936-8cdfae30db74',
      {
        region: 'eu-west-1',
        accountId: '123456789012',
        accessKeyId: 'AKIAEXAMPLE123456789',
        secretAccessKey: 'secret-example-key-1234567890',
        configurationSet: 'baci-marketing-events',
        configured: true,
      },
      fetchImpl
    );

    expect(insertedTenant).toMatchObject({
      sending_domain: 'usebaci.com',
      from_email: 'newsletter@usebaci.com',
      verification_status: 'pending',
    });
    expect(associatedResources).toEqual([
      'arn:aws:ses:eu-west-1:123456789012:identity/usebaci.com',
      'arn:aws:ses:eu-west-1:123456789012:configuration-set/baci-marketing-events',
    ]);
  });
});
