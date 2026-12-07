import { describe, expect, it } from 'vitest';
import { resolveQuoteCatalogItems } from './resolve-quote-catalog-items';
import { createProductsQueryMock } from './resolve-quote-catalog-items.test-helpers';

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

  it('normalizes uppercase product_id UUIDs to match lowercase database product IDs', async () => {
    const uppercaseProductId = productId.toUpperCase();
    const mock = createProductsQueryMock({
      byId: [
        {
          id: productId.toLowerCase(),
          name: 'iPhone 15 Pro',
          weight_value: 0.45,
          weight_unit: 'kg',
          dimensions: { length: 16, width: 8, height: 4, unit: 'cm' },
          commodity_code: '851712',
        },
      ],
    });

    const result = await resolveQuoteCatalogItems(mock.supabase, 'merchant-1', [
      {
        product_id: `  ${uppercaseProductId}  `,
        name: 'Client Alias',
        quantity: 1,
        weight: 1,
        value: 900_000,
      },
    ]);

    expect(mock.inCalls).toContainEqual(['id', [productId.toLowerCase()]]);
    expect(result[0]).toEqual({
      product_id: `  ${uppercaseProductId}  `,
      name: 'iPhone 15 Pro',
      quantity: 1,
      weight: 0.45,
      value: 900_000,
      hsCode: '851712',
      length: 16,
      width: 8,
      height: 4,
    });
  });
});
