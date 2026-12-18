import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { loadMcpProductVariants } from './product-variants';

function createSupabase() {
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    ilike: vi.fn(),
    limit: vi.fn(),
    single: vi.fn(),
  };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  query.ilike.mockReturnValue(query);
  query.limit.mockReturnValue(query);
  return {
    from: vi.fn(() => query),
    rpc: vi.fn(),
    query,
  };
}

describe('loadMcpProductVariants inventory & offer allocations', () => {
  it('marks serialized_strict variants with zero available_units as out_of_stock even under an unmanaged parent', async () => {
    const supabase = createSupabase();
    supabase.query.single.mockResolvedValue({
      data: {
        id: 'phone-1',
        name: 'Phone',
        manage_stock: false,
        has_variants: true,
        has_condition_offers: false,
        color: null,
        color_images: null,
      },
      error: null,
    });
    supabase.rpc.mockResolvedValue({
      data: [
        {
          attributes: { storage: '128GB', color: 'Black' },
          price_override: 450000,
          stock_quantity: 3,
          effective_policy: 'serialized_strict',
          available_units: 0,
        },
        {
          attributes: { storage: '256GB', color: 'Blue' },
          price_override: 520000,
          stock_quantity: 0,
          effective_policy: 'serialized_then_unlimited',
          available_units: 0,
        },
      ],
      error: null,
    });
    const result = await loadMcpProductVariants({
      args: { product_id: 'phone-1' },
      merchantId: 'merchant-1',
      supabase: supabase as unknown as SupabaseClient,
      sanitizeString: (value) => value,
      formatPrice: (p) => `₦${p}`,
      getSafeCatalogImageUrl: (url) => url ?? undefined,
    });

    expect(result.content[0].text).not.toContain('128GB');
    expect(result.content[0].text).toContain(
      'storage: 256GB, color: Blue - ₦520000 (In Stock)'
    );
    expect(result.structuredContent.variants).toEqual([
      expect.objectContaining({
        attributes: { storage: '128GB', color: 'Black' },
        availability: 'out_of_stock',
        stock_quantity: 0,
      }),
      expect.objectContaining({
        attributes: { storage: '256GB', color: 'Blue' },
        availability: 'in_stock',
        stock_quantity: null,
      }),
    ]);
  });

  it('binds finite zero condition-offer allocations even under an unmanaged parent', async () => {
    const supabase = createSupabase();
    supabase.query.single.mockResolvedValue({
      data: {
        id: 'phone-1',
        name: 'Phone',
        manage_stock: false,
        has_variants: false,
        has_condition_offers: true,
        inventory_tracking_policy: 'serialized_then_unlimited',
        color: null,
        color_images: null,
      },
      error: null,
    });
    supabase.rpc.mockResolvedValue({
      data: [
        {
          product_id: 'phone-1',
          offer_id: 'offer-used-zero',
          condition: 'used',
          price_basis: 70000,
          allocatable_stock: 0,
          effective_policy: 'serialized_then_unlimited',
          parent_eligible: true,
          grade: null,
          condition_notes: null,
        },
        {
          product_id: 'phone-1',
          offer_id: 'offer-open-unbounded',
          condition: 'open_box',
          price_basis: 85000,
          allocatable_stock: null,
          effective_policy: 'serialized_then_unlimited',
          parent_eligible: true,
          grade: null,
          condition_notes: null,
        },
      ],
      error: null,
    });

    const result = await loadMcpProductVariants({
      args: { product_id: 'phone-1' },
      merchantId: 'merchant-1',
      supabase: supabase as unknown as SupabaseClient,
      sanitizeString: (value) => value,
      formatPrice: String,
      getSafeCatalogImageUrl: () => undefined,
    });

    expect(result.content[0].text).toContain('• used: 70000 - Out of Stock');
    expect(result.content[0].text).toContain('• open_box: 85000 - In Stock');
    expect(result.structuredContent.condition_offers).toEqual([
      expect.objectContaining({
        offer_id: 'offer-used-zero',
        stock_quantity: 0,
        availability: 'out_of_stock',
      }),
      expect.objectContaining({
        offer_id: 'offer-open-unbounded',
        stock_quantity: null,
        availability: 'in_stock',
      }),
    ]);
  });
});
