import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { buildStorefrontQuoteRequest } from './build-storefront-quote-request';

const sender = {
  name: 'Merchant',
  phone: '+2348000000000',
  address: '10 Warehouse Road',
  city: 'Ikeja',
  state: 'Lagos',
  country: 'Nigeria',
  countryCode: 'NG',
};

const baseReceiver = {
  name: 'Buyer',
  phone: '',
  address: '12 Admiralty Way',
  city: 'Lekki',
  state: 'Lagos',
  country: 'Nigeria',
  countryCode: 'NG',
};

describe('buildStorefrontQuoteRequest', () => {
  it('hydrates items from catalog when merchant_rates_only is false', async () => {
    const productId = '550e8400-e29b-41d4-a716-446655440000';
    const limit = vi.fn().mockResolvedValue({
      data: [
        {
          id: productId,
          name: 'iPhone 15 Pro',
          weight_value: 500,
          weight_unit: 'g',
          dimensions: null,
          commodity_code: '851712',
        },
      ],
      error: null,
    });
    const supabase = {
      from: vi.fn(() => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        in: vi.fn().mockReturnThis(),
        limit,
      })),
    } as unknown as SupabaseClient;

    const result = await buildStorefrontQuoteRequest({
      data: {
        shipmentType: 'domestic',
        deliveryPreference: 'door',
        receiver: baseReceiver,
        items: [
          {
            product_id: productId,
            name: 'Stale',
            quantity: 1,
            weight: 1,
            value: 900_000,
          },
        ],
      },
      merchantId: 'merchant-1',
      quoteSession: 'session-1',
      sender,
      supabase,
    });

    expect(result.items[0]).toMatchObject({
      name: 'iPhone 15 Pro',
      weight: 0.5,
      value: 900_000,
      hsCode: '851712',
    });
    expect(result.receiver.phone).toBe('');
    expect(result.sessionId).toBe('session-1');
  });

  it('skips catalog lookup on merchant_rates_only fast path', async () => {
    const from = vi.fn();
    const supabase = { from } as unknown as SupabaseClient;

    const result = await buildStorefrontQuoteRequest({
      data: {
        merchant_rates_only: true,
        shipmentType: 'domestic',
        receiver: baseReceiver,
        items: [{ name: 'Phone', quantity: 1, weight: 1, value: 50_000 }],
      },
      merchantId: 'merchant-1',
      quoteSession: 'session-1',
      sender,
      supabase,
    });

    expect(from).not.toHaveBeenCalled();
    expect(result.items).toEqual([
      { name: 'Phone', quantity: 1, weight: 1, value: 50_000 },
    ]);
  });
});
