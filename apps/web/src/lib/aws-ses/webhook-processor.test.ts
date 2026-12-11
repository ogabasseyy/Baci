import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { processSesWebhookEvent } from './webhook-processor';

describe('processSesWebhookEvent', () => {
  const recordSuppressionInserts: unknown[] = [];
  const rpcCalls: Array<{ fn: string; params: Record<string, unknown> }> = [];
  let deliveryRow: Record<string, unknown> | null;
  let testDelivery: { merchant_id: string; recipient_email: string } | null;
  let rpcError: { message: string } | null;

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
          };
        }
        if (table === 'email_campaign_test_reservations') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: testDelivery, error: null }),
              }),
            }),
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
        throw new Error(`Unexpected table ${table}`);
      },
      rpc: (fn: string, params: Record<string, unknown>) => {
        rpcCalls.push({ fn, params });
        return {
          single: async () => ({
            data: rpcError
              ? null
              : {
                  transitioned: true,
                  tenant_id: 'tenant-1',
                  sent_count: 50,
                  delivered_count: 0,
                  bounce_count: 3,
                  permanent_bounce_count: 3,
                  complaint_count: 0,
                  unsubscribe_count: 0,
                  tenant_paused: true,
                },
            error: rpcError,
          }),
        };
      },
    } as unknown as SupabaseClient;
  }

  beforeEach(() => {
    recordSuppressionInserts.length = 0;
    rpcCalls.length = 0;
    rpcError = null;
    testDelivery = null;
    deliveryRow = {
      id: 'del-1',
      campaign_id: 'camp-1',
      merchant_id: 'merchant-1',
      status: 'sent',
      delivered_at: null,
    };
  });

  it('records hard bounce suppression and invokes atomic delivery event RPC', async () => {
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
      fn: 'record_email_campaign_delivery_event',
      params: {
        p_event_type: 'permanent_bounce',
        p_delivery_id: 'del-1',
      },
    });
  });

  it('records Delivery events through the atomic delivery event RPC', async () => {
    const res = await processSesWebhookEvent(makeSupabase(), {
      eventType: 'Delivery',
      messageId: 'ses-1',
      recipients: ['ok@example.com'],
    });

    expect(res).toEqual({ matchedDelivery: true });
    expect(rpcCalls[0]).toEqual({
      fn: 'record_email_campaign_delivery_event',
      params: {
        p_event_type: 'delivery',
        p_delivery_id: 'del-1',
      },
    });
  });

  it('propagates atomic RPC errors so webhooks retry cleanly', async () => {
    rpcError = { message: 'serialization failure' };

    await expect(
      processSesWebhookEvent(makeSupabase(), {
        eventType: 'Complaint',
        messageId: 'ses-1',
        recipients: ['spam@example.com'],
      })
    ).rejects.toThrow(
      'Failed to record complaint delivery event: serialization failure'
    );
  });

  it('suppresses a bounced test recipient without updating campaign counters', async () => {
    deliveryRow = null;
    testDelivery = {
      merchant_id: 'merchant-1',
      recipient_email: 'test@example.com',
    };
    const result = await processSesWebhookEvent(makeSupabase(), {
      eventType: 'Bounce',
      messageId: 'ses-test',
      recipients: ['test@example.com', 'other@example.com'],
      isPermanent: true,
    });

    expect(result).toEqual({ matchedDelivery: true });
    expect(recordSuppressionInserts).toEqual([
      expect.objectContaining({
        email: 'test@example.com',
        merchant_id: 'merchant-1',
        reason: 'hard_bounce',
      }),
    ]);
    expect(rpcCalls).toEqual([]);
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
    expect(rpcCalls).toHaveLength(0);
    warnSpy.mockRestore();
  });
});
