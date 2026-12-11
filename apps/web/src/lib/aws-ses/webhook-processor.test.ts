import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { processSesWebhookEvent } from './webhook-processor';

describe('processSesWebhookEvent', () => {
  const recordSuppressionInserts: unknown[] = [];
  const deliveryUpdates: unknown[] = [];
  const tenantUpdates: unknown[] = [];
  const rpcCalls: Array<{ fn: string; params: Record<string, unknown> }> = [];
  let deliveryRow: Record<string, unknown> | null;
  let transitionedRow: Record<string, unknown> | null;

  function makeSupabase(): SupabaseClient {
    return {
      from: (table: string) => {
        if (table === 'email_campaign_deliveries') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: deliveryRow, error: null }),
              }),
            }),
            update: (values: unknown) => {
              deliveryUpdates.push(values);
              const chain = {
                eq: () => chain,
                neq: () => chain,
                is: () => chain,
                select: () => ({
                  maybeSingle: async () => ({
                    data: transitionedRow,
                    error: null,
                  }),
                }),
              };
              return chain;
            },
          };
        }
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
              recordSuppressionInserts.push(values);
              return { error: null };
            },
          };
        }
        if (table === 'email_tenants') {
          return {
            update: (values: unknown) => ({
              eq: async () => {
                tenantUpdates.push(values);
                return { error: null };
              },
            }),
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
      rpc: (fn: string, params: Record<string, unknown>) => {
        rpcCalls.push({ fn, params });
        return {
          single: async () => ({
            data: {
              tenant_id: 'tenant-1',
              sent_count: 50,
              bounce_count: 3,
              permanent_bounce_count: 3,
              complaint_count: 0,
            },
            error: null,
          }),
        };
      },
    } as unknown as SupabaseClient;
  }

  beforeEach(() => {
    recordSuppressionInserts.length = 0;
    deliveryUpdates.length = 0;
    tenantUpdates.length = 0;
    rpcCalls.length = 0;
    deliveryRow = {
      id: 'del-1',
      campaign_id: 'camp-1',
      merchant_id: 'merchant-1',
      status: 'sent',
      delivered_at: null,
    };
    transitionedRow = { id: 'del-1' };
  });

  it('records hard bounce suppression, increments bounce_count, and auto-pauses above 5%', async () => {
    const res = await processSesWebhookEvent(makeSupabase(), {
      eventType: 'Bounce',
      messageId: 'ses-1',
      recipients: ['bad@example.com'],
      isPermanent: true,
    });

    expect(res).toEqual({ matchedDelivery: true });
    expect(recordSuppressionInserts[0]).toMatchObject({
      email: 'bad@example.com',
      merchant_id: 'merchant-1',
      reason: 'hard_bounce',
    });
    expect(rpcCalls[0]).toEqual({
      fn: 'increment_email_campaign_counter',
      params: { p_campaign_id: 'camp-1', p_counter: 'permanent_bounce_count' },
    });
    expect(tenantUpdates[0]).toMatchObject({ reputation_status: 'paused' });
  });

  it('skips suppression for unmatched bounce without a delivery row', async () => {
    deliveryRow = null;
    const warnSpy = vi
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    const res = await processSesWebhookEvent(makeSupabase(), {
      eventType: 'Bounce',
      messageId: 'ses-unmatched',
      recipients: ['bad@example.com'],
      isPermanent: true,
    });

    expect(res).toEqual({ matchedDelivery: false });
    expect(recordSuppressionInserts).toHaveLength(0);
    warnSpy.mockRestore();
  });
});
