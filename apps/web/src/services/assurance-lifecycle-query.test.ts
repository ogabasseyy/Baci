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

  it('does not fall back to order.created_at when delivered_at is null on delivered orders', async () => {
    const { supabase, now } = makeSnapshotSupabase({
      policiesPages: [
        [
          {
            id: 'pol-deliv-null',
            order_id: 'ord-deliv-null',
            order_item_id: 'item-pol-null',
            customer_id: 'cust-1',
            customer_name: 'Ada',
            customer_email: 'ada@example.com',
            customer_phone: null,
            mycover_policy_number: 'MCA-NULL',
            status: 'active',
            inspection_status: 'pending',
            inspection_link: 'https://inspect.mycover.ai/null',
            claim_status: null,
            claim_stage: null,
            claim_link: null,
            certificate_url: null,
            policy_expiry_date: '2027-06-01T00:00:00Z',
            activation_failure_reason: null,
            source: 'merchant_confirm',
            items_insured: { product_name: 'iPhone 16' },
            created_at: '2026-12-01T00:00:00Z',
          },
        ],
      ],
      itemsPages: [
        [
          {
            id: 'item-deliv-null',
            order_id: 'ord-item-null',
            name: 'MacBook Pro',
            orders: {
              id: 'ord-item-null',
              order_number: 'ORD-ITEM-NULL',
              customer_id: 'cust-2',
              customer_name: 'Sade',
              customer_email: 'sade@example.com',
              customer_phone: null,
              payment_status: 'paid',
              shipping_status: 'delivered',
              delivered_at: null,
              created_at: '2026-11-20T00:00:00Z',
            },
          },
        ],
      ],
      missingOrders: [
        {
          id: 'ord-deliv-null',
          order_number: 'ORD-POL-NULL',
          customer_id: 'cust-1',
          customer_name: 'Ada',
          customer_email: 'ada@example.com',
          customer_phone: null,
          payment_status: 'paid',
          shipping_status: 'delivered',
          delivered_at: null,
          created_at: '2026-11-20T00:00:00Z',
        },
      ],
    });

    const snapshot = await getMerchantAssuranceLifecycleSnapshot(
      supabase,
      'merch-1',
      now
    );

    const policyRow = snapshot.rows.find(
      (r) => r.policyId === 'pol-deliv-null'
    );
    expect(policyRow?.orderDelivered).toBe(true);
    expect(policyRow?.daysSinceDelivery).toBeNull();

    const itemRow = snapshot.rows.find(
      (r) => r.orderItemId === 'item-deliv-null'
    );
    expect(itemRow?.orderDelivered).toBe(true);
    expect(itemRow?.daysSinceDelivery).toBeNull();
    expect(itemRow?.edgeFlags).not.toContain('stale_unactivated_14d');
  });

  it('resolves deliveredAt from shipments when carrier webhook left orders.delivered_at null', async () => {
    const { supabase, now } = makeSnapshotSupabase({
      policiesPages: [
        [
          {
            id: 'pol-ship-deliv',
            order_id: 'ord-ship-pol',
            order_item_id: null,
            customer_id: 'cust-1',
            customer_name: 'Ada',
            customer_email: 'ada@example.com',
            customer_phone: null,
            mycover_policy_number: 'MCA-SHIP',
            status: 'active',
            inspection_status: 'pending',
            inspection_link: 'https://inspect.mycover.ai/ship',
            claim_status: null,
            claim_stage: null,
            claim_link: null,
            certificate_url: null,
            policy_expiry_date: '2027-06-01T00:00:00Z',
            activation_failure_reason: null,
            source: 'merchant_confirm',
            items_insured: { product_name: 'iPhone 16' },
            created_at: '2026-12-01T00:00:00Z',
          },
        ],
      ],
      itemsPages: [
        [
          {
            id: 'item-ship-deliv',
            order_id: 'ord-ship-item',
            name: 'MacBook Pro',
            orders: {
              id: 'ord-ship-item',
              order_number: 'ORD-SHIP-ITEM',
              customer_id: 'cust-2',
              customer_name: 'Sade',
              customer_email: 'sade@example.com',
              customer_phone: null,
              payment_status: 'paid',
              shipping_status: 'delivered',
              delivered_at: null,
              created_at: '2026-11-20T00:00:00Z',
            },
          },
        ],
      ],
      missingOrders: [
        {
          id: 'ord-ship-pol',
          order_number: 'ORD-SHIP-POL',
          customer_id: 'cust-1',
          customer_name: 'Ada',
          customer_email: 'ada@example.com',
          customer_phone: null,
          payment_status: 'paid',
          shipping_status: 'delivered',
          delivered_at: null,
          created_at: '2026-11-20T00:00:00Z',
        },
      ],
      shipments: [
        { order_id: 'ord-ship-pol', delivered_at: '2026-12-10T08:00:00Z' },
        { order_id: 'ord-ship-item', delivered_at: '2026-11-30T08:00:00Z' },
      ],
    });

    const snapshot = await getMerchantAssuranceLifecycleSnapshot(
      supabase,
      'merch-1',
      now
    );

    const policyRow = snapshot.rows.find(
      (r) => r.policyId === 'pol-ship-deliv'
    );
    expect(policyRow?.deliveredAt).toBe('2026-12-10T08:00:00Z');
    expect(policyRow?.daysSinceDelivery).toBe(6);

    const itemRow = snapshot.rows.find(
      (r) => r.orderItemId === 'item-ship-deliv'
    );
    expect(itemRow?.deliveredAt).toBe('2026-11-30T08:00:00Z');
    expect(itemRow?.daysSinceDelivery).toBe(16);
    expect(itemRow?.edgeFlags).toContain('stale_unactivated_14d');
  });
});
