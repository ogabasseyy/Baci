import type { SupabaseClient } from '@supabase/supabase-js';
import { vi } from 'vitest';

export function createDispatcherSupabaseMock(options?: {
  noUpdate?: boolean;
  unverified?: boolean;
  reputationStatus?: 'healthy' | 'paused';
  deliveriesCount?: number;
  subject?: string;
  htmlBody?: string;
  textBody?: string;
  recipientName?: string;
  alreadyStarted?: boolean;
  testQuotaReached?: boolean;
}) {
  const campaignUpdates: unknown[] = [];
  const deliveryOutcomes: unknown[] = [];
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
    aws_tenant_name: 'baci-merchant-1',
    aws_configuration_set: '',
    sending_domain: 'ogabassey.com',
    from_email: 'newsletter@ogabassey.com',
    from_name: 'Ogabassey',
    reply_to_email: 'support@ogabassey.com',
    verification_status: options?.unverified ? 'pending' : 'verified',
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
    rpc: (name: string) => {
      if (name === 'reserve_email_campaign_test') {
        return {
          single: async () => ({
            data: {
              outcome: options?.testQuotaReached ? 'quota_reached' : 'reserved',
              reservation_id: options?.testQuotaReached
                ? null
                : 'test-reservation',
            },
            error: null,
          }),
        };
      }
      if (name === 'record_email_campaign_test_message') {
        return Promise.resolve({ data: true, error: null });
      }
      if (name === 'email_worker_start_delivery') {
        return Promise.resolve({
          data: options?.alreadyStarted ? null : '2026-12-11T12:00:00Z',
          error: null,
        });
      }
      return {
        single: async () => ({
          data: { claimed: true, outcome: 'claimed', claim_token: 'claim-1' },
          error: null,
        }),
      };
    },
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
                maybeSingle: () => {
                  campaignUpdates.push(values);
                  return {
                    data: options?.noUpdate
                      ? null
                      : {
                          id: campaign.id,
                          sent_count: 1,
                          status: values.status,
                        },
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
          update: (values: { status?: string }) => {
            const chain = {
              eq: () => chain,
              is: () => chain,
              select: () => chain,
              maybeSingle: () => {
                if (values.status) deliveryOutcomes.push(values);
                return {
                  data: options?.alreadyStarted ? null : { id: 'delivery-1' },
                  error: null,
                };
              },
            };
            return chain;
          },
          insert: async () => ({ error: null }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    }),
  } as unknown as SupabaseClient;

  return { supabase, campaignUpdates, deliveryOutcomes };
}
