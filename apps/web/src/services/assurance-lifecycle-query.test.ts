// @vitest-environment node

import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { getMerchantAssuranceLifecycleSnapshot } from './assurance-lifecycle-query';

function makeSnapshotSupabase(overrides?: {
  policiesPages?: Record<string, unknown>[][];
  itemsPages?: Record<string, unknown>[][];
  missingOrders?: Record<string, unknown>[];
}) {
  const now = new Date('2026-12-16T08:00:00Z');
  const defaultPolicies = [
    {
      id: 'pol-1',
      order_id: 'ord-1',
      order_item_id: 'item-1',
      customer_id: 'cust-1',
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
      customer_id: 'cust-2',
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
  const defaultItems = [
    {
      id: 'item-1',
      order_id: 'ord-1',
      name: 'iPhone 15',
      orders: {
        id: 'ord-1',
        order_number: 'ORD-1',
        customer_id: 'cust-1',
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
        customer_id: 'cust-sade',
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

  const policiesPages = overrides?.policiesPages ?? [defaultPolicies];
  const itemsPages = overrides?.itemsPages ?? [defaultItems];
  const missingOrders = overrides?.missingOrders ?? [];
  let polPageIdx = 0;
  let itemPageIdx = 0;

  return {
    now,
    supabase: {
      from: vi.fn((table: string) => {
        if (table === 'order_insurance_policies') {
          return {
            select: () => ({
              eq: () => ({
                order: () => ({
                  order: () => ({
                    range: () =>
                      Promise.resolve({
                        data: policiesPages[polPageIdx++] ?? [],
                        error: null,
                      }),
                  }),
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
                    order: () => ({
                      range: () =>
                        Promise.resolve({
                          data: itemsPages[itemPageIdx++] ?? [],
                          error: null,
                        }),
                    }),
                  }),
                }),
              }),
            }),
          };
        }
        if (table === 'orders') {
          return {
            select: () => ({
              eq: () => ({
                in: () => Promise.resolve({ data: missingOrders, error: null }),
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
    expect(unactivated?.customerId).toBe('cust-sade');
    expect(unactivated?.edgeFlags).toContain('stale_unactivated_14d');
    expect(unactivated?.reminders).toHaveLength(1);
  });

  it('respects 30-day expiry window, ignores terminal policies in unactivated items, paginates policies, and flags refunded orders', async () => {
    const firstPage = Array.from({ length: 500 }, (_, i) => ({
      id: `pol-fill-${i}`,
      order_id: null,
      order_item_id: null,
      customer_id: null,
      customer_name: 'Filler',
      customer_email: null,
      customer_phone: null,
      mycover_policy_number: `MCA-F-${i}`,
      status: 'active',
      inspection_status: 'completed',
      inspection_link: null,
      claim_status: null,
      claim_stage: null,
      claim_link: null,
      certificate_url: null,
      policy_expiry_date: '2027-06-01T00:00:00Z',
      activation_failure_reason: null,
      source: 'mycover_import',
      items_insured: { product_name: 'Device' },
      created_at: '2026-12-01T00:00:00Z',
    }));
    const secondPage = [
      {
        id: 'pol-expired-item',
        order_id: 'ord-exp',
        order_item_id: 'item-exp',
        customer_id: 'cust-exp',
        customer_name: 'Seyi',
        customer_email: 'seyi@example.com',
        customer_phone: null,
        mycover_policy_number: 'MCA-EXP',
        status: 'expired',
        inspection_status: 'completed',
        inspection_link: null,
        claim_status: null,
        claim_stage: null,
        claim_link: null,
        certificate_url: null,
        policy_expiry_date: '2026-11-01T00:00:00Z',
        activation_failure_reason: null,
        source: 'merchant_confirm',
        items_insured: { product_name: 'Pixel 8' },
        created_at: '2025-11-01T00:00:00Z',
      },
      {
        id: 'pol-refunded',
        order_id: 'ord-refunded',
        order_item_id: 'item-refunded',
        customer_id: 'cust-ref',
        customer_name: 'Chidi',
        customer_email: 'chidi@example.com',
        customer_phone: null,
        mycover_policy_number: 'MCA-REF',
        status: 'active',
        inspection_status: 'completed',
        inspection_link: null,
        claim_status: null,
        claim_stage: null,
        claim_link: null,
        certificate_url: null,
        policy_expiry_date: '2027-08-01T00:00:00Z',
        activation_failure_reason: null,
        source: 'merchant_confirm',
        items_insured: { product_name: 'iPhone 16' },
        created_at: '2026-12-01T00:00:00Z',
      },
      {
        id: 'pol-expired-failed-insp',
        order_id: null,
        order_item_id: null,
        customer_id: 'cust-exp2',
        customer_name: 'Bisi',
        customer_email: 'bisi@example.com',
        customer_phone: null,
        mycover_policy_number: 'MCA-EXP-2',
        status: 'expired',
        inspection_status: 'failed',
        inspection_link: 'https://inspect.mycover.ai/old',
        claim_status: null,
        claim_stage: null,
        claim_link: null,
        certificate_url: null,
        policy_expiry_date: '2026-10-01T00:00:00Z',
        activation_failure_reason: null,
        source: 'merchant_confirm',
        items_insured: { product_name: 'Samsung S24' },
        created_at: '2025-10-01T00:00:00Z',
      },
    ];

    const { supabase, now } = makeSnapshotSupabase({
      policiesPages: [firstPage, secondPage],
      itemsPages: [
        [
          {
            id: 'item-exp',
            order_id: 'ord-exp',
            name: 'Pixel 8',
            orders: {
              id: 'ord-exp',
              order_number: 'ORD-EXP',
              customer_id: 'cust-exp',
              customer_name: 'Seyi',
              customer_email: 'seyi@example.com',
              customer_phone: null,
              payment_status: 'paid',
              shipping_status: 'delivered',
              delivered_at: '2025-11-01T00:00:00Z',
              created_at: '2025-10-30T00:00:00Z',
            },
          },
        ],
      ],
      missingOrders: [
        {
          id: 'ord-refunded',
          order_number: 'ORD-REF',
          customer_id: 'cust-ref',
          customer_name: 'Chidi',
          customer_email: 'chidi@example.com',
          customer_phone: null,
          payment_status: 'refunded',
          shipping_status: 'cancelled',
          delivered_at: null,
          created_at: '2026-12-01T00:00:00Z',
        },
      ],
    });

    const snapshot = await getMerchantAssuranceLifecycleSnapshot(
      supabase,
      'merch-1',
      now
    );

    const farExpiry = snapshot.rows.find((r) => r.policyId === 'pol-fill-0');
    expect(farExpiry?.stage).toBe('active_protected');
    expect(farExpiry?.daysRemaining).toBeNull();

    // Expired policy from page 2 keeps item-exp out of needs_activation
    expect(snapshot.kpis.needsActivation).toBe(0);
    expect(snapshot.rows.some((r) => r.rowKey === 'item:item-exp')).toBe(false);

    // Refunded (undelivered/cancelled) order was loaded independently and flagged
    const refundedRow = snapshot.rows.find(
      (r) => r.policyId === 'pol-refunded'
    );
    expect(refundedRow?.stage).toBe('needs_attention');
    expect(refundedRow?.edgeFlags).toContain('refunded_with_active_policy');
    expect(refundedRow?.orderNumber).toBe('ORD-REF');
    expect(refundedRow?.customerId).toBe('cust-ref');
    expect(refundedRow?.orderDelivered).toBe(false);
    expect(refundedRow?.daysSinceDelivery).toBeNull();

    // Terminal standalone policy keeps 'expired' stage even when inspection_status='failed'
    const expiredFailedRow = snapshot.rows.find(
      (r) => r.policyId === 'pol-expired-failed-insp'
    );
    expect(expiredFailedRow?.stage).toBe('expired');
    expect(expiredFailedRow?.orderDelivered).toBe(true);
    expect(expiredFailedRow?.edgeFlags).not.toContain(
      'inspection_retake_needed'
    );
  });
});
