import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { processEmailUnsubscribe } from './unsubscribe-processor';

describe('processEmailUnsubscribe', () => {
  it('records suppression, unsubscribes newsletter row, and commits delivery/counter atomically', async () => {
    const newsletterUpdates: unknown[] = [];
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
        throw new Error(`Unexpected table ${table}`);
      },
      rpc: (fn: string, params: Record<string, unknown>) => {
        rpcCalls.push({ fn, params });
        return {
          single: async () => ({ data: { transitioned: true }, error: null }),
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
    expect(rpcCalls[0]).toEqual({
      fn: 'record_email_campaign_delivery_event',
      params: {
        p_event_type: 'unsubscribe',
        p_campaign_id: 'camp-1',
        p_recipient_email: 'shopper@example.com',
      },
    });
  });

  it('throws when the atomic unsubscribe RPC fails', async () => {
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
            insert: async () => ({ error: null }),
          };
        }
        if (table === 'newsletter_subscribers') {
          return {
            update: () => ({
              eq: () => ({
                eq: async () => ({ error: null }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
      rpc: () => ({
        single: async () => ({
          data: null,
          error: { message: 'deadlock detected' },
        }),
      }),
    } as unknown as SupabaseClient;

    await expect(
      processEmailUnsubscribe(supabase, {
        email: 'shopper@example.com',
        merchantId: 'merchant-1',
        campaignId: 'camp-1',
      })
    ).rejects.toThrow(
      'Failed to record unsubscribe delivery event: deadlock detected'
    );
  });
});
