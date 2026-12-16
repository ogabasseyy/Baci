// @vitest-environment node

import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { getMerchantAssuranceLifecycleSnapshot } from './assurance-lifecycle-query';

function makeSnapshotSupabase() {
  const now = new Date('2026-12-16T08:00:00Z');
  const policies = [
    {
      id: 'pol-1',
      order_id: 'ord-1',
      order_item_id: 'item-1',
      customer_name: 'Ada',
      customer_email: 'ada@example.com',
      customer_phone: '+234801',
      mycover_policy_number: 'MCA-1',
      status: 'active',
      inspection_status: 'pending',
      inspection_link: 'https://inspect.mycover.ai/1',
      claim_status: null,
      claim_stage: null,
      claim_link: null,
      certificate_url: null,
      policy_expiry_date: '2027-01-03T00:00:00Z',
      activation_failure_reason: null,
      source: 'merchant_confirm',
      items_insured: { product_name: 'iPhone 15' },
      created_at: '2026-12-01T00:00:00Z',
    },
    {
      id: 'pol-2',
      order_id: null,
      order_item_id: null,
      customer_name: 'Tunde',
      customer_email: 'tunde@example.com',
      customer_phone: null,
      mycover_policy_number: 'MCA-2',
      status: 'active',
      inspection_status: null,
      inspection_link: null,
      claim_status: null,
      claim_stage: null,
      claim_link: null,
      certificate_url: null,
      policy_expiry_date: '2027-01-05T00:00:00Z',
      activation_failure_reason: null,
      source: 'mycover_import',
      items_insured: { product_name: 'Galaxy S24' },
      created_at: '2026-12-01T00:00:00Z',
    },
  ];
  const items = [
    {
      id: 'item-1',
      order_id: 'ord-1',
      name: 'iPhone 15',
      orders: {
        id: 'ord-1',
        order_number: 'ORD-1',
        customer_name: 'Ada',
        customer_email: 'ada@example.com',
        customer_phone: '+234801',
        payment_status: 'paid',
        shipping_status: 'delivered',
        delivered_at: '2026-12-01T00:00:00Z',
        created_at: '2026-12-01T00:00:00Z',
      },
    },
    {
      id: 'item-2',
      order_id: 'ord-2',
      name: 'MacBook Pro M3',
      orders: {
        id: 'ord-2',
        order_number: 'ORD-2',
        customer_name: 'Sade',
        customer_email: 'sade@example.com',
        customer_phone: null,
        payment_status: 'paid',
        shipping_status: 'delivered',
        delivered_at: '2026-11-25T00:00:00Z',
        created_at: '2026-11-24T00:00:00Z',
      },
    },
  ];
  const events = [
    {
      id: 'ev-1',
      policy_id: null,
      order_item_id: 'item-2',
      event_type: 'activation_reminder_d2',
      channel: 'email',
      status: 'sent',
      created_at: now.toISOString(),
    },
  ];

  return {
    now,
    supabase: {
      from: vi.fn((table: string) => {
        if (table === 'order_insurance_policies') {
          return {
            select: () => ({
              eq: () => ({
                order: () => ({
                  limit: () => Promise.resolve({ data: policies, error: null }),
                }),
              }),
            }),
          };
        }
        if (table === 'order_items') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  eq: () => ({
                    limit: () => Promise.resolve({ data: items, error: null }),
                  }),
                }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                limit: () => Promise.resolve({ data: events, error: null }),
              }),
            }),
          }),
        };
      }),
    } as unknown as SupabaseClient,
  };
}

describe('getMerchantAssuranceLifecycleSnapshot', () => {
  it('classifies pending inspection, expiring soon, unactivated stale items, and reminder chips', async () => {
    const { supabase, now } = makeSnapshotSupabase();
    const snapshot = await getMerchantAssuranceLifecycleSnapshot(
      supabase,
      'merch-1',
      now
    );

    expect(snapshot.kpis).toEqual({
      needsActivation: 1,
      pendingInspection: 1,
      activeClaims: 0,
      expiringSoon: 1,
      activePolicies: 2,
      inTransit: 0,
      needsAttention: 1,
    });

    const unactivated = snapshot.rows.find((r) => r.orderItemId === 'item-2');
    expect(unactivated?.stage).toBe('needs_activation');
    expect(unactivated?.edgeFlags).toContain('stale_unactivated_14d');
    expect(unactivated?.reminders).toHaveLength(1);
  });
});
