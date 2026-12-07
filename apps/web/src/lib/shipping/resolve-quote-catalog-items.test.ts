import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { resolveQuoteCatalogItems } from './resolve-quote-catalog-items';

interface CatalogProductRow {
  commodity_code: string | null;
  dimensions: unknown;
  id: string;
  name: string;
  weight_unit: string | null;
  weight_value: number | null;
}

function createProductsQueryMock(options: {
  byId?: CatalogProductRow[];
  byName?: CatalogProductRow[];
  byIlike?: CatalogProductRow[];
  error?: { message: string } | null;
}) {
  const selectCalls: string[] = [];
  const eqCalls: [string, unknown][] = [];
  const inCalls: [string, unknown[]][] = [];
  const ilikeCalls: [string, string][] = [];

  const from = vi.fn((table: string) => {
    if (table !== 'products') {
      throw new Error(`Unexpected table: ${table}`);
    }

    const filters = {
      idIn: false,
      nameIn: false,
      nameIlike: false,
    };

    const builder = {
      select: vi.fn((columns: string) => {
        selectCalls.push(columns);
        return builder;
      }),
      eq: vi.fn((column: string, value: unknown) => {
        eqCalls.push([column, value]);
        return builder;
      }),
      in: vi.fn((column: string, values: unknown[]) => {
        inCalls.push([column, values]);
        if (column === 'id') filters.idIn = true;
        if (column === 'name') filters.nameIn = true;
        return builder;
      }),
      ilike: vi.fn((column: string, pattern: string) => {
        ilikeCalls.push([column, pattern]);
        if (column === 'name') filters.nameIlike = true;
        return builder;
      }),
      limit: vi.fn(async () => {
        if (options.error) {
          return { data: null, error: options.error };
        }
        if (filters.idIn) {
          return { data: options.byId ?? [], error: null };
        }
        if (filters.nameIn) {
          return { data: options.byName ?? [], error: null };
        }
        if (filters.nameIlike) {
          return { data: options.byIlike ?? [], error: null };
        }
        return { data: [], error: null };
      }),
    };

    return builder;
  });

  return {
    supabase: { from } as unknown as SupabaseClient,
    from,
    selectCalls,
    eqCalls,
    inCalls,
    ilikeCalls,
  };
}

describe('resolveQuoteCatalogItems', () => {
  const productId = '550e8400-e29b-41d4-a716-446655440000';

  it('hydrates weight, dimensions, name, and hsCode by product_id while preserving client value', async () => {
    const mock = createProductsQueryMock({
      byId: [
        {
          id: productId,
          name: 'iPhone 15 Pro Max',
          weight_value: 2500,
          weight_unit: 'g',
          dimensions: { length: 10, width: 5, height: 2, unit: 'in' },
          commodity_code: ' 851713 ',
        },
      ],
    });

    const result = await resolveQuoteCatalogItems(mock.supabase, 'merchant-1', [
      {
        product_id: productId,
        name: 'Client Temp Name',
        quantity: 2,
        weight: 1,
        value: 0,
        category: 'electronics',
      },
    ]);

    expect(mock.selectCalls).toEqual([
      'id, name, weight_value, weight_unit, dimensions, commodity_code',
    ]);
    expect(mock.eqCalls).toEqual([
      ['merchant_id', 'merchant-1'],
      ['status', 'active'],
    ]);
    expect(result).toEqual([
      {
        product_id: productId,
        name: 'iPhone 15 Pro Max',
        quantity: 2,
        weight: 2.5,
        value: 0,
        category: 'electronics',
        hsCode: '851713',
        length: 25.4,
        width: 12.7,
        height: 5.08,
      },
    ]);
  });

  it('strips stale client dimensions when the matched catalog product has no dimensions', async () => {
    const mock = createProductsQueryMock({
      byId: [
        {
          id: productId,
          name: 'USB-C Cable',
          weight_value: 0.2,
          weight_unit: 'kg',
          dimensions: null,
          commodity_code: null,
        },
      ],
    });

    const result = await resolveQuoteCatalogItems(mock.supabase, 'merchant-1', [
      {
        product_id: productId,
        name: 'USB-C Cable',
        quantity: 1,
        weight: 1,
        value: 5_000,
        hsCode: '854442',
        length: 20,
        width: 10,
        height: 5,
      },
    ]);

    expect(result[0]).toEqual({
      product_id: productId,
      name: 'USB-C Cable',
      quantity: 1,
      weight: 0.2,
      value: 5_000,
      hsCode: '854442',
    });
    expect(result[0]).not.toHaveProperty('length');
    expect(result[0]).not.toHaveProperty('width');
    expect(result[0]).not.toHaveProperty('height');
  });

  it('uses legacy normalized name fallback when product_id is omitted and the match is unambiguous', async () => {
    const mock = createProductsQueryMock({
      byIlike: [
        {
          id: productId,
          name: 'MacBook Pro 14',
          weight_value: 2,
          weight_unit: 'lb',
          dimensions: { depth: 30, width: 22, height: 3, unit: 'cm' },
          commodity_code: '847130',
        },
      ],
    });

    const result = await resolveQuoteCatalogItems(mock.supabase, 'merchant-1', [
      {
        name: '  macbook   pro 14 ',
        quantity: 1,
        weight: 1,
        value: 1_500_000,
      },
    ]);

    expect(result[0]).toMatchObject({
      name: 'MacBook Pro 14',
      quantity: 1,
      value: 1_500_000,
      hsCode: '847130',
      length: 30,
      width: 22,
      height: 3,
    });
    expect(result[0]?.weight).toBeCloseTo(0.90718474, 6);
  });

  it('hydrates legacy name-only items when duplicate name rows share identical physical metadata', async () => {
    const mock = createProductsQueryMock({
      byName: [
        {
          id: '550e8400-e29b-41d4-a716-446655440001',
          name: 'AirPods Pro',
          weight_value: 300,
          weight_unit: 'g',
          dimensions: { length: 10, width: 10, height: 5, unit: 'cm' },
          commodity_code: '851830',
        },
        {
          id: '550e8400-e29b-41d4-a716-446655440002',
          name: 'AirPods Pro',
          weight_value: 0.3,
          weight_unit: 'kg',
          dimensions: { length: 100, width: 100, height: 50, unit: 'mm' },
          commodity_code: ' 851830 ',
        },
      ],
    });

    const result = await resolveQuoteCatalogItems(mock.supabase, 'merchant-1', [
      {
        name: 'AirPods Pro',
        quantity: 1,
        weight: 1,
        value: 250_000,
      },
    ]);

    expect(result[0]).toEqual({
      name: 'AirPods Pro',
      quantity: 1,
      weight: 0.3,
      value: 250_000,
      hsCode: '851830',
      length: 10,
      width: 10,
      height: 5,
    });
  });

  it('falls back to client metadata when legacy name matches multiple rows with conflicting physical metadata', async () => {
    const mock = createProductsQueryMock({
      byName: [
        {
          id: '550e8400-e29b-41d4-a716-446655440001',
          name: 'Galaxy Tab',
          weight_value: 0.5,
          weight_unit: 'kg',
          dimensions: null,
          commodity_code: null,
        },
        {
          id: '550e8400-e29b-41d4-a716-446655440002',
          name: 'Galaxy Tab',
          weight_value: 0.8,
          weight_unit: 'kg',
          dimensions: null,
          commodity_code: null,
        },
      ],
    });

    const clientItem = {
      name: 'Galaxy Tab',
      quantity: 1,
      weight: 1,
      value: 300_000,
    };

    const result = await resolveQuoteCatalogItems(mock.supabase, 'merchant-1', [
      clientItem,
    ]);

    expect(result).toEqual([clientItem]);
  });

  it('falls back cleanly to client items when the products query errors', async () => {
    const mock = createProductsQueryMock({
      error: { message: 'database unavailable' },
    });

    const clientItem = {
      product_id: productId,
      name: 'Phone',
      quantity: 1,
      weight: 1,
      value: 100_000,
    };

    const result = await resolveQuoteCatalogItems(mock.supabase, 'merchant-1', [
      clientItem,
    ]);

    expect(result).toEqual([clientItem]);
  });
});
