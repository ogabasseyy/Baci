// @vitest-environment node

import { describe, expect, it } from 'vitest';
import {
  classifyPolicyRow,
  daysBetween,
  fetchAllPages,
  formatAssuranceDeviceLabel,
  type OrderJoinRow,
  type PolicyQueryRow,
} from './assurance-lifecycle-types';

function makePolicy(overrides?: Partial<PolicyQueryRow>): PolicyQueryRow {
  return {
    id: 'pol-1',
    order_id: 'ord-1',
    order_item_id: 'item-1',
    customer_id: 'cust-1',
    customer_name: 'Ada',
    customer_email: 'ada@example.com',
    customer_phone: '0801',
    mycover_policy_number: 'MCA-1',
    status: 'active',
    inspection_status: 'completed',
    inspection_link: null,
    claim_status: null,
    claim_stage: null,
    claim_link: null,
    certificate_url: null,
    policy_expiry_date: '2027-06-01T00:00:00Z',
    activation_failure_reason: null,
    source: 'merchant_confirm',
    items_insured: { product_name: 'iPhone 16' },
    created_at: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

function makeOrder(overrides?: Partial<OrderJoinRow>): OrderJoinRow {
  return {
    id: 'ord-1',
    order_number: 'ORD-1',
    customer_id: 'cust-1',
    customer_name: 'Ada',
    customer_email: 'ada@example.com',
    customer_phone: '0801',
    payment_status: 'paid',
    shipping_status: 'delivered',
    delivered_at: '2026-12-01T00:00:00Z',
    created_at: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

describe('assurance-lifecycle-types', () => {
  const now = new Date('2026-12-16T08:00:00Z');

  it('formats device labels with product_name, make/model, and fallback', () => {
    expect(
      formatAssuranceDeviceLabel({ product_name: ' iPhone 16 Pro ' })
    ).toBe('iPhone 16 Pro');
    expect(
      formatAssuranceDeviceLabel({
        device_make: 'Samsung',
        device_model: 'S24',
      })
    ).toBe('Samsung S24');
    expect(formatAssuranceDeviceLabel(null)).toBe('Insured Device');
  });

  it('computes non-negative whole days between timestamps and guards invalid input', () => {
    expect(daysBetween(now, '2026-12-10T08:00:00Z')).toBe(6);
    expect(daysBetween(now, '2026-12-20T08:00:00Z')).toBe(0);
    expect(daysBetween(now, 'not-a-date')).toBeNull();
    expect(daysBetween(now, null)).toBeNull();
  });

  it('classifies policy stages and edge flags accurately', () => {
    expect(classifyPolicyRow(makePolicy(), makeOrder(), now)).toMatchObject({
      stage: 'active_protected',
      edgeFlags: [],
      daysRemaining: null,
    });

    expect(
      classifyPolicyRow(
        makePolicy({ policy_expiry_date: '2026-12-26T08:00:00Z' }),
        makeOrder(),
        now
      )
    ).toMatchObject({
      stage: 'expiring_soon',
      daysRemaining: 10,
    });

    expect(
      classifyPolicyRow(
        makePolicy({ inspection_status: 'pending' }),
        makeOrder(),
        now
      ).stage
    ).toBe('pending_inspection');

    expect(
      classifyPolicyRow(
        makePolicy({ claim_status: 'offer_sent' }),
        makeOrder(),
        now
      ).stage
    ).toBe('active_claims');

    expect(
      classifyPolicyRow(
        makePolicy({
          status: 'processing',
          created_at: '2026-12-10T00:00:00Z',
        }),
        makeOrder({ payment_status: 'refunded' }),
        now
      )
    ).toMatchObject({
      stage: 'needs_attention',
      edgeFlags: ['refunded_with_active_policy', 'processing_stuck'],
    });

    expect(
      classifyPolicyRow(
        makePolicy({ status: 'expired', inspection_status: 'failed' }),
        makeOrder(),
        now
      )
    ).toMatchObject({
      stage: 'expired',
      edgeFlags: [],
    });
  });

  it('paginates fetchAllPages until short batch and throws on Supabase error', async () => {
    const pages = await fetchAllPages(
      async (from, to) => {
        expect(to - from + 1).toBe(2);
        return from === 0
          ? { data: ['a', 'b'], error: null }
          : { data: ['c'], error: null };
      },
      2,
      10
    );
    expect(pages).toEqual(['a', 'b', 'c']);

    await expect(
      fetchAllPages(async () => ({
        data: null,
        error: { message: 'boom' },
      }))
    ).rejects.toThrow('boom');
  });
});
