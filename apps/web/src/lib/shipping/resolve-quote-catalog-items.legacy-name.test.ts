import { describe, expect, it } from 'vitest';
import { resolveQuoteCatalogItems } from './resolve-quote-catalog-items';
import { createProductsQueryMock } from './resolve-quote-catalog-items.test-helpers';

describe('resolveQuoteCatalogItems legacy name fallback', () => {
  const productId = '550e8400-e29b-41d4-a716-446655440000';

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

  it('checks normalized ilike candidates even when exact name lookup found a row', async () => {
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
      ],
      byIlike: [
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
          name: 'Galaxy  Tab',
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

    expect(mock.ilikeCalls).toContainEqual(['name', '%Galaxy%Tab%']);
    expect(result).toEqual([clientItem]);
  });

  it('paginates broad ilike candidates with deterministic id ordering so multi-page accessory rows do not hide a unique match', async () => {
    const accessories = Array.from({ length: 105 }, (_, index) => ({
      id: `550e8400-e29b-41d4-a716-446655441${String(index).padStart(3, '0')}`,
      name: `MacBook Pro 14 Sleeve ${index + 1}`,
      weight_value: 0.2,
      weight_unit: 'kg',
      dimensions: null,
      commodity_code: null,
    }));
    const targetId = '550e8400-e29b-41d4-a716-446655449999';
    const mock = createProductsQueryMock({
      byIlike: [
        // Reverse-ordered unsorted fixture ensures `.order('id', { ascending: true })`
        // actually drives pagination boundaries across both pages.
        {
          id: targetId,
          name: 'MacBook Pro 14',
          weight_value: 2,
          weight_unit: 'kg',
          dimensions: { length: 32, width: 22, height: 2, unit: 'cm' },
          commodity_code: '847130',
        },
        ...accessories.reverse(),
      ],
    });

    const result = await resolveQuoteCatalogItems(mock.supabase, 'merchant-1', [
      {
        name: 'macbook pro 14',
        quantity: 1,
        weight: 1,
        value: 1_500_000,
      },
    ]);

    expect(mock.orderCalls).toContainEqual(['id', { ascending: true }]);
    expect(mock.rangeCalls).toEqual([
      [0, 99],
      [100, 199],
    ]);
    expect(result[0]).toEqual({
      name: 'MacBook Pro 14',
      quantity: 1,
      weight: 2,
      value: 1_500_000,
      hsCode: '847130',
      length: 32,
      width: 22,
      height: 2,
    });
  });
});
