// @vitest-environment node

import { describe, expect, it } from 'vitest';
import { getMerchantAssuranceLifecycleSnapshot } from './assurance-lifecycle-query';
import { makeSnapshotSupabase } from './assurance-lifecycle-query.test-helpers';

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

  it('includes out_for_delivery and in_transit orders in the in-transit cohort and skips cancelled/returned/failed', async () => {
    const baseOrder = {
      customer_id: 'cust-tr',
      customer_name: 'Kemi',
      customer_email: 'kemi@example.com',
      customer_phone: null,
      payment_status: 'paid',
      delivered_at: null,
      created_at: '2026-12-10T00:00:00Z',
    };
    const { supabase, now } = makeSnapshotSupabase({
      policiesPages: [[]],
      itemsPages: [
        [
          {
            id: 'item-out',
            order_id: 'ord-out',
            name: 'iPhone 16',
            orders: {
              ...baseOrder,
              id: 'ord-out',
              order_number: 'ORD-OUT',
              shipping_status: 'out_for_delivery',
            },
          },
          {
            id: 'item-tr',
            order_id: 'ord-tr',
            name: 'Pixel 9',
            orders: {
              ...baseOrder,
              id: 'ord-tr',
              order_number: 'ORD-TR',
              shipping_status: 'in_transit',
            },
          },
          {
            id: 'item-ret',
            order_id: 'ord-ret',
            name: 'Galaxy S24',
            orders: {
              ...baseOrder,
              id: 'ord-ret',
              order_number: 'ORD-RET',
              shipping_status: 'returned',
            },
          },
        ],
      ],
    });

    const snapshot = await getMerchantAssuranceLifecycleSnapshot(
      supabase,
      'merch-1',
      now
    );

    expect(snapshot.kpis.inTransit).toBe(2);
    expect(snapshot.rows.map((r) => r.orderItemId)).toEqual([
      'item-out',
      'item-tr',
    ]);
    for (const row of snapshot.rows) {
      expect(row.stage).toBe('in_transit');
      expect(row.orderDelivered).toBe(false);
    }
  });
});
