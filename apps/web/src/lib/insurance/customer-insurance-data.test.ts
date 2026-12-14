// @vitest-environment node

import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/insurance/config', () => ({
  getMyCoverGadgetProductId: () => 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
  getMyCoverLaptopProductId: () => '5776bfc5-a387-4980-8ca4-708c0f083314',
}));

import {
  buildActivatableAssuranceItems,
  isStaleUnstartedActivationPolicy,
  loadProductAssuranceMetadata,
} from './customer-insurance-data';

describe('customer-insurance-data', () => {
  it('loads product category and brand metadata and preserves Laptop Basic eligibility under NGN 100,000', async () => {
    const orders = [
      {
        id: 'order-1',
        order_number: 'OG-3001',
        payment_status: 'paid',
        shipping_status: 'delivered',
        delivered_at: '2026-12-01T10:00:00Z',
        created_at: '2026-11-30T10:00:00Z',
        order_items: [
          {
            id: 'item-1',
            product_id: 'prod-dell-1',
            name: 'Inspiron 15',
            price: 75_000,
            has_assurance: true,
            assurance_fee: 3_750,
          },
        ],
      },
    ];

    const supabase = {
      from: vi.fn((table: string) => {
        if (table === 'products') {
          return {
            select: () => ({
              in: async () => ({
                data: [
                  {
                    id: 'prod-dell-1',
                    category: 'Laptops',
                    brand: 'Dell',
                  },
                ],
                error: null,
              }),
            }),
          };
        }
        return {};
      }),
    } as unknown as SupabaseClient;

    const productMetaById = await loadProductAssuranceMetadata(
      supabase,
      orders
    );
    const items = buildActivatableAssuranceItems(orders, [], productMetaById);

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      orderItemId: 'item-1',
      deviceType: 'Laptop',
      deviceMake: 'Dell',
      mycoverProductId: '5776bfc5-a387-4980-8ca4-708c0f083314',
    });
  });

  it('keeps paid delivered devices activatable even if the catalog product was later miscategorized as Accessories', async () => {
    const orders = [
      {
        id: 'order-2',
        order_number: 'OG-3002',
        payment_status: 'paid',
        shipping_status: 'delivered',
        delivered_at: '2026-12-01T10:00:00Z',
        created_at: '2026-11-30T10:00:00Z',
        order_items: [
          {
            id: 'item-2',
            product_id: 'prod-s24',
            name: 'Samsung Galaxy S24',
            price: 950_000,
            has_assurance: true,
            assurance_fee: 47_500,
          },
        ],
      },
    ];

    const supabase = {
      from: vi.fn((table: string) => {
        if (table === 'products') {
          return {
            select: () => ({
              in: async () => ({
                data: [
                  {
                    id: 'prod-s24',
                    category: 'Accessories',
                    brand: 'Samsung',
                  },
                ],
                error: null,
              }),
            }),
          };
        }
        return {};
      }),
    } as unknown as SupabaseClient;

    const productMetaById = await loadProductAssuranceMetadata(
      supabase,
      orders
    );
    const items = buildActivatableAssuranceItems(orders, [], productMetaById);

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      orderItemId: 'item-2',
      name: 'Samsung Galaxy S24',
      deviceMake: 'Samsung',
    });
  });

  it('keeps stale unstarted processing claims activatable while excluding active or started claims', () => {
    const nowMs = Date.UTC(2026, 11, 8, 10, 0, 0);
    const staleTimestamp = new Date(nowMs - 3 * 60_000).toISOString();
    const freshTimestamp = new Date(nowMs - 30_000).toISOString();

    const orders = [
      {
        id: 'order-stale',
        order_number: 'OG-3003',
        payment_status: 'paid',
        shipping_status: 'delivered',
        delivered_at: '2026-12-08T08:00:00Z',
        created_at: '2026-12-08T08:00:00Z',
        order_items: [
          {
            id: 'item-stale',
            product_id: 'prod-1',
            name: 'iPhone 16',
            price: 900_000,
            has_assurance: true,
            assurance_fee: 45_000,
          },
          {
            id: 'item-fresh',
            product_id: 'prod-1',
            name: 'iPhone 16 Pro',
            price: 1_200_000,
            has_assurance: true,
            assurance_fee: 60_000,
          },
          {
            id: 'item-started',
            product_id: 'prod-1',
            name: 'iPhone 16 Pro Max',
            price: 1_500_000,
            has_assurance: true,
            assurance_fee: 75_000,
          },
        ],
      },
    ];

    const policies = [
      {
        order_id: 'order-stale',
        order_item_id: 'item-stale',
        status: 'processing',
        mycover_request_id: null,
        mycover_policy_number: null,
        updated_at: staleTimestamp,
      },
      {
        order_id: 'order-stale',
        order_item_id: 'item-fresh',
        status: 'processing',
        mycover_request_id: null,
        mycover_policy_number: null,
        updated_at: freshTimestamp,
      },
      {
        order_id: 'order-stale',
        order_item_id: 'item-started',
        status: 'processing',
        mycover_request_id: 'req-123',
        mycover_policy_number: null,
        updated_at: staleTimestamp,
      },
    ];

    expect(isStaleUnstartedActivationPolicy(policies[0], nowMs)).toBe(true);
    expect(isStaleUnstartedActivationPolicy(policies[1], nowMs)).toBe(false);
    expect(isStaleUnstartedActivationPolicy(policies[2], nowMs)).toBe(false);

    const items = buildActivatableAssuranceItems(
      orders,
      policies,
      undefined,
      nowMs
    );
    expect(items.map((item) => item.orderItemId)).toEqual(['item-stale']);
  });
});
