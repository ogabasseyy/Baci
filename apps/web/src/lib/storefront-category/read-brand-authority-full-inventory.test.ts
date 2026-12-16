import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import type { RawDbProduct } from '@/lib/normalize-product';
import {
  createMockIndexedReadSupabase,
  makeIndexedReadProduct,
  mockHydrate,
  setupIndexedReadTest,
} from './get-cached-brand-authority-inventory.indexed-read.test-support';
import {
  BRAND_AUTHORITY_MAX_QUERY_PAGES,
  BRAND_AUTHORITY_QUERY_PAGE_SIZE,
  matchesBrandAuthorityCategory,
  OPTIONAL_AUTHORITY_INVENTORY_MAX_PRODUCTS,
  readBrandAuthorityFullInventory,
} from './read-brand-authority-full-inventory';

function toRawDbProduct(overrides: Partial<RawDbProduct> = {}): RawDbProduct {
  return {
    ...makeIndexedReadProduct('p-1', '2026-12-16T00:00:00Z'),
    compare_at_price: undefined,
    ...overrides,
  };
}

describe('matchesBrandAuthorityCategory', () => {
  it('matches product_categories, direct categories, and string category slugs', () => {
    expect(matchesBrandAuthorityCategory(toRawDbProduct(), 'smartphones')).toBe(
      true
    );
    expect(
      matchesBrandAuthorityCategory(
        toRawDbProduct({
          category: 'Other',
          product_categories: undefined,
          categories: {
            id: 'c2',
            name: 'Gaming Laptops',
            slug: 'gaming-laptops',
          },
        }),
        'gaming-laptops'
      )
    ).toBe(true);
    expect(
      matchesBrandAuthorityCategory(
        toRawDbProduct({
          category: 'Smart Phones',
          categories: undefined,
          product_categories: undefined,
        }),
        'smart-phones'
      )
    ).toBe(true);
    expect(
      matchesBrandAuthorityCategory(
        toRawDbProduct({
          category: 'Laptops',
          categories: { id: 'c3', name: 'Laptops', slug: 'laptops' },
          product_categories: [
            { categories: { id: 'c3', name: 'Laptops', slug: 'laptops' } },
          ],
        }),
        'smartphones'
      )
    ).toBe(false);
  });
});

describe('readBrandAuthorityFullInventory', () => {
  setupIndexedReadTest();

  it('hydrates matched IDs by PK in RPC order and filters mismatched/out-of-stock rows', async () => {
    const pFirst = makeIndexedReadProduct('p-first', '2026-12-16T06:00:00Z');
    const pSecond = makeIndexedReadProduct('p-second', '2026-12-15T12:00:00Z');
    const pOos = {
      ...makeIndexedReadProduct('p-oos', '2026-12-16T05:00:00Z'),
      stock: 0,
      stock_quantity: 0,
      manage_stock: true,
    };
    const pWrongCat = {
      ...makeIndexedReadProduct('p-wrong', '2026-12-16T07:00:00Z'),
      category: 'Laptops',
      categories: { id: 'c2', name: 'Laptops', slug: 'laptops' },
      product_categories: [
        { categories: { id: 'c2', name: 'Laptops', slug: 'laptops' } },
      ],
    };

    const mock = createMockIndexedReadSupabase({
      rpcResult: {
        data: {
          categoryAvailable: true,
          truncated: false,
          products: [
            { id: pFirst.id },
            { id: pWrongCat.id },
            { id: pOos.id },
            { id: pSecond.id },
          ],
        },
        error: null,
      },
      pkResults: [{ data: [pSecond, pOos, pWrongCat, pFirst], error: null }],
    });

    const result = await readBrandAuthorityFullInventory(
      mock.client as unknown as SupabaseClient,
      'merchant-1',
      'smartphones',
      ['Google']
    );

    expect(mock.rpc).toHaveBeenCalledWith(
      'get_storefront_brand_authority_pool_v1',
      {
        p_merchant_id: 'merchant-1',
        p_category_slug: 'smartphones',
        p_brands: ['Google'],
        p_max_products: OPTIONAL_AUTHORITY_INVENTORY_MAX_PRODUCTS,
      }
    );
    expect(mock.rangeCalls).toEqual([]);
    expect(mock.inCalls).toEqual([
      ['id', [pFirst.id, pWrongCat.id, pOos.id, pSecond.id]],
    ]);
    expect(result).toEqual([pFirst, pSecond]);
  });

  it('returns empty immediately when RPC reports category unavailable or empty pool', async () => {
    const mock = createMockIndexedReadSupabase({
      rpcResult: {
        data: { categoryAvailable: false, truncated: false, products: [] },
        error: null,
      },
    });

    await expect(
      readBrandAuthorityFullInventory(
        mock.client as unknown as SupabaseClient,
        'merchant-1',
        'smartphones',
        ['Google']
      )
    ).resolves.toEqual([]);
    expect(mock.fromCalls).toEqual([]);
    expect(mockHydrate).not.toHaveBeenCalled();
  });

  it('falls back to paginated range scans when pool is truncated and enforces page ceiling', async () => {
    const p1 = makeIndexedReadProduct('p-1', '2026-12-16T02:00:00Z');
    const truncatedMock = createMockIndexedReadSupabase({
      rpcResult: {
        data: {
          categoryAvailable: true,
          truncated: true,
          products: [{ id: p1.id }],
        },
        error: null,
      },
      rangeResults: [{ data: [p1], error: null }],
    });

    const result = await readBrandAuthorityFullInventory(
      truncatedMock.client as unknown as SupabaseClient,
      'merchant-1',
      'smartphones',
      ['Google']
    );
    expect(truncatedMock.rangeCalls).toEqual([
      [0, BRAND_AUTHORITY_QUERY_PAGE_SIZE - 1],
    ]);
    expect(result).toEqual([p1]);

    const fullPage = Array.from(
      { length: BRAND_AUTHORITY_QUERY_PAGE_SIZE },
      (_, idx) =>
        makeIndexedReadProduct(`p-page-${idx}`, '2026-12-16T01:00:00Z')
    );
    const ceilingMock = createMockIndexedReadSupabase({
      rangeResults: Array.from(
        { length: BRAND_AUTHORITY_MAX_QUERY_PAGES },
        () => ({
          data: fullPage,
          error: null,
        })
      ),
    });
    const clientWithoutRpc = {
      from: ceilingMock.client.from,
    } as unknown as SupabaseClient;

    await expect(
      readBrandAuthorityFullInventory(
        clientWithoutRpc,
        'merchant-1',
        'smartphones',
        ['Google']
      )
    ).rejects.toThrow(
      'Brand authority inventory scan exceeded maximum page ceiling'
    );
  });
});
