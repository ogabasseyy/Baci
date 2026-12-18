import type { SupabaseClient } from '@supabase/supabase-js';
import { vi } from 'vitest';

export function makeSnapshotSupabase(overrides?: {
  policiesPages?: Record<string, unknown>[][];
  itemsPages?: Record<string, unknown>[][];
  missingOrders?: Record<string, unknown>[];
  shipments?: Array<{ order_id: string; delivered_at: string | null }>;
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
  const shipments = overrides?.shipments ?? [];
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
        if (table === 'shipments') {
          return {
            select: () => ({
              in: () => ({
                not: () => Promise.resolve({ data: shipments, error: null }),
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
