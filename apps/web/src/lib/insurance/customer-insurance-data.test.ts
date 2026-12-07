// @vitest-environment node

import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/env', () => ({
  getMyCoverGadgetProductId: () => 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
  getMyCoverLaptopProductId: () => '5776bfc5-a387-4980-8ca4-708c0f083314',
}));

import {
  buildActivatableAssuranceItems,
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
});
