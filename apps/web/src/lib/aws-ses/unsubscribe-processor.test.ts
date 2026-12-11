import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { processEmailUnsubscribe } from './unsubscribe-processor';

describe('processEmailUnsubscribe', () => {
  it('records suppression, unsubscribes newsletter row, marks delivery suppressed, and increments counter', async () => {
    const newsletterUpdates: unknown[] = [];
    const deliveryUpdates: unknown[] = [];
    const suppressionInserts: unknown[] = [];
    const rpcCalls: Array<{ fn: string; params: Record<string, unknown> }> = [];

    const supabase = {
      from: (table: string) => {
        if (table === 'email_suppressions') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: null, error: null }),
                }),
              }),
            }),
            insert: async (values: unknown) => {
              suppressionInserts.push(values);
              return { error: null };
            },
          };
        }
        if (table === 'newsletter_subscribers') {
          return {
            update: (values: unknown) => ({
              eq: () => ({
                eq: async () => {
                  newsletterUpdates.push(values);
                  return { error: null };
                },
              }),
            }),
          };
        }
        if (table === 'email_campaign_deliveries') {
          return {
            update: (values: unknown) => {
              deliveryUpdates.push(values);
              const chain = {
                eq: () => chain,
                in: () => chain,
                select: () => ({
                  maybeSingle: async () => ({
                    data: { id: 'del-1' },
                    error: null,
                  }),
                }),
              };
              return chain;
            },
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
      rpc: (fn: string, params: Record<string, unknown>) => {
        rpcCalls.push({ fn, params });
        return {
          single: async () => ({ data: { unsubscribe_count: 1 }, error: null }),
        };
      },
    } as unknown as SupabaseClient;

    const result = await processEmailUnsubscribe(supabase, {
      email: 'shopper@example.com',
      merchantId: 'merchant-1',
      campaignId: 'camp-1',
    });

    expect(result).toEqual({ incremented: true });
    expect(suppressionInserts[0]).toMatchObject({ reason: 'unsubscribed' });
    expect(newsletterUpdates[0]).toMatchObject({ status: 'unsubscribed' });
    expect(deliveryUpdates[0]).toMatchObject({ status: 'suppressed' });
    expect(rpcCalls[0]).toEqual({
      fn: 'increment_email_campaign_counter',
      params: { p_campaign_id: 'camp-1', p_counter: 'unsubscribe_count' },
    });
  });
});
