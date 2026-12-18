import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import {
  buildOrderStatusUpdates,
  syncOrderShippingDeliveryFromTracking,
  syncOrderShippingDeliveryFromWebhook,
} from '@/lib/orders/order-delivery-update';

function makeTrackingDb(firstResult: { error: unknown } = { error: null }) {
  const calls: {
    payload: Record<string, unknown>;
    eq?: [string, unknown];
    isNull?: [string, unknown];
  }[] = [];

  const supabase = {
    from: vi.fn(() => ({
      update: vi.fn((payload: Record<string, unknown>) => {
        const entry: (typeof calls)[number] = { payload };
        const chain = {
          eq: vi.fn((col: string, val: unknown) => {
            entry.eq = [col, val];
            if (calls.length === 0) {
              calls.push(entry);
              return Promise.resolve(firstResult);
            }
            return chain;
          }),
          is: vi.fn((col: string, val: unknown) => {
            entry.isNull = [col, val];
            calls.push(entry);
            return Promise.resolve({ error: null });
          }),
        };
        return chain;
      }),
    })),
  } as unknown as Pick<SupabaseClient, 'from'>;

  return { supabase, calls };
}

describe('order-delivery-update helpers', () => {
  it('sets delivered_at on delivered/completed orders only when existingDeliveredAt is missing', () => {
    const fixed = new Date('2026-12-16T12:00:00.000Z');
    expect(
      buildOrderStatusUpdates({
        shipping_status: 'delivered',
        existingDeliveredAt: null,
        now: fixed,
      })
    ).toEqual({
      shipping_status: 'delivered',
      delivered_at: '2026-12-16T12:00:00.000Z',
    });

    expect(
      buildOrderStatusUpdates({
        shipping_status: 'completed',
        existingDeliveredAt: '2026-12-10T00:00:00.000Z',
        now: fixed,
      })
    ).toEqual({
      shipping_status: 'completed',
    });

    expect(
      buildOrderStatusUpdates({
        payment_status: 'paid',
        shipping_status: 'shipped',
        notes: 'packed',
        existingDeliveredAt: null,
        now: fixed,
      })
    ).toEqual({
      payment_status: 'paid',
      shipping_status: 'shipped',
      notes: 'packed',
    });
  });

  it('persists webhook delivered_at on delivered events and omits it otherwise', async () => {
    const updates: Record<string, unknown>[] = [];
    const supabase = {
      from: vi.fn(() => ({
        update: vi.fn((payload: Record<string, unknown>) => {
          updates.push(payload);
          return { eq: vi.fn().mockResolvedValue({ error: null }) };
        }),
      })),
    } as unknown as Pick<SupabaseClient, 'from'>;

    const deliveredStatus = await syncOrderShippingDeliveryFromWebhook(
      supabase,
      'ord-1',
      'delivered',
      new Date('2026-12-15T09:30:00.000Z')
    );
    expect(deliveredStatus).toBe('delivered');
    expect(updates[0]).toEqual({
      shipping_status: 'delivered',
      delivered_at: '2026-12-15T09:30:00.000Z',
    });

    const transitStatus = await syncOrderShippingDeliveryFromWebhook(
      supabase,
      'ord-2',
      'in_transit',
      new Date('2026-12-15T10:00:00.000Z')
    );
    expect(transitStatus).toBe('shipped');
    expect(updates[1]).toEqual({ shipping_status: 'shipped' });
  });

  it('writes carrierDeliveredAt directly when provided by tracking', async () => {
    const { supabase, calls } = makeTrackingDb();
    const res = await syncOrderShippingDeliveryFromTracking(supabase, {
      orderId: 'ord-1',
      shippingStatus: 'delivered',
      carrierDeliveredAt: '2026-12-14T08:00:00.000Z',
    });

    expect(res.error).toBeNull();
    expect(calls).toEqual([
      {
        payload: {
          shipping_status: 'delivered',
          delivered_at: '2026-12-14T08:00:00.000Z',
        },
        eq: ['id', 'ord-1'],
      },
    ]);
  });

  it('preserves existing delivered_at using an is-null guard when tracking omits actualDelivery', async () => {
    const { supabase, calls } = makeTrackingDb();
    const now = new Date('2026-12-16T15:00:00.000Z');
    const res = await syncOrderShippingDeliveryFromTracking(supabase, {
      orderId: 'ord-1',
      shippingStatus: 'delivered',
      carrierDeliveredAt: undefined,
      now,
    });

    expect(res.error).toBeNull();
    expect(calls).toEqual([
      { payload: { shipping_status: 'delivered' }, eq: ['id', 'ord-1'] },
      {
        payload: { delivered_at: '2026-12-16T15:00:00.000Z' },
        eq: ['id', 'ord-1'],
        isNull: ['delivered_at', null],
      },
    ]);
  });

  it('skips delivered_at backfill and returns error when order status update fails', async () => {
    const { supabase, calls } = makeTrackingDb({ error: { message: 'rls' } });
    const res = await syncOrderShippingDeliveryFromTracking(supabase, {
      orderId: 'ord-1',
      shippingStatus: 'delivered',
      carrierDeliveredAt: undefined,
    });

    expect(res.error).toEqual({ message: 'rls' });
    expect(calls).toHaveLength(1);
  });
});
