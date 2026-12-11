import { describe, expect, it } from 'vitest';
import { resolveQuoteCatalogItems } from './resolve-quote-catalog-items';
import { createProductsQueryMock } from './resolve-quote-catalog-items.test-helpers';

describe('resolveQuoteCatalogItems legacy lookup caps and errors', () => {
  it('leaves exact-name hits unchanged when a distinct legacy name sits beyond the 20-query fallback cap', async () => {
    const mock = createProductsQueryMock({
      byName: [
        {
          id: '550e8400-e29b-41d4-a716-446655440921',
          name: 'Item 21',
          weight_value: 5,
          weight_unit: 'kg',
          dimensions: null,
          commodity_code: null,
        },
      ],
    });

    const items = Array.from({ length: 21 }, (_, index) => ({
      name: `Item ${index + 1}`,
      quantity: 1,
      weight: 1,
      value: 10_000,
    }));

    const result = await resolveQuoteCatalogItems(
      mock.supabase,
      'merchant-1',
      items
    );

    expect(mock.ilikeCalls).toHaveLength(20);
    expect(result[20]).toEqual(items[20]);
  });

  it('leaves an item unchanged when exact-name matched but its normalized ilike lookup fails', async () => {
    const mock = createProductsQueryMock({
      byName: [
        {
          id: '550e8400-e29b-41d4-a716-446655440901',
          name: 'Galaxy Tab',
          weight_value: 0.5,
          weight_unit: 'kg',
          dimensions: null,
          commodity_code: null,
        },
      ],
      ilikeError: { message: 'timeout' },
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

  it('leaves an item unchanged at the 2,000-row ilike cap when match is missed or partial before a later conflict', async () => {
    const buildAccessories = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        id: `550e8400-e29b-41d4-a716-${String(index + 1).padStart(12, '0')}`,
        name: `Laptop Sleeve ${index + 1}`,
        weight_value: 0.2,
        weight_unit: 'kg',
        dimensions: null,
        commodity_code: null,
      }));

    const clientItem = {
      name: 'Laptop',
      quantity: 1,
      weight: 1,
      value: 500_000,
    };

    // Case A: normalized match sits past row 2,000 -> leaves client item intact
    const mockMissedAtCap = createProductsQueryMock({
      byIlike: [
        ...buildAccessories(2000),
        {
          id: '550e8400-e29b-41d4-a716-999999999999',
          name: 'Laptop',
          weight_value: 2,
          weight_unit: 'kg',
          dimensions: null,
          commodity_code: null,
        },
      ],
    });
    expect(
      await resolveQuoteCatalogItems(mockMissedAtCap.supabase, 'merchant-1', [
        clientItem,
      ])
    ).toEqual([clientItem]);
    expect(mockMissedAtCap.rangeCalls).toHaveLength(20);

    // Case B: single candidate before cap, conflicting spelling after row 2,000 -> incomplete search must not accept partial match
    const mockConflictPastCap = createProductsQueryMock({
      byIlike: [
        {
          id: '550e8400-e29b-41d4-a716-000000000000',
          name: 'Laptop',
          weight_value: 1.5,
          weight_unit: 'kg',
          dimensions: null,
          commodity_code: null,
        },
        ...buildAccessories(1999),
        {
          id: '550e8400-e29b-41d4-a716-999999999999',
          name: 'Laptop ',
          weight_value: 3.5,
          weight_unit: 'kg',
          dimensions: null,
          commodity_code: null,
        },
      ],
    });
    expect(
      await resolveQuoteCatalogItems(
        mockConflictPastCap.supabase,
        'merchant-1',
        [clientItem]
      )
    ).toEqual([clientItem]);
    expect(mockConflictPastCap.rangeCalls).toHaveLength(20);
  });
});
