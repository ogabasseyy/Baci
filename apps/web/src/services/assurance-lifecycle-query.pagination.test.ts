// @vitest-environment node

import { describe, expect, it } from 'vitest';
import { getMerchantAssuranceLifecycleSnapshot } from './assurance-lifecycle-query';
import { makeSnapshotSupabase } from './assurance-lifecycle-query.test-helpers';

describe('getMerchantAssuranceLifecycleSnapshot pagination and edge cases', () => {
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

    expect(snapshot.kpis.needsActivation).toBe(0);
    expect(snapshot.rows.some((r) => r.rowKey === 'item:item-exp')).toBe(false);

    const refundedRow = snapshot.rows.find(
      (r) => r.policyId === 'pol-refunded'
    );
    expect(refundedRow?.stage).toBe('needs_attention');
    expect(refundedRow?.edgeFlags).toContain('refunded_with_active_policy');
    expect(refundedRow?.orderNumber).toBe('ORD-REF');
    expect(refundedRow?.customerId).toBe('cust-ref');
    expect(refundedRow?.orderDelivered).toBe(false);
    expect(refundedRow?.daysSinceDelivery).toBeNull();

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
