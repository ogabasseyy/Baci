import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildHostBootstrapProductSnippet } from './host-bootstrap-product-snippet';

describe('host-bootstrap-product-snippet', () => {
  it('merges live host price and availability onto cached enriched variants without dropping sku, storage, or color', () => {
    const ctx: {
      remember?: (cache: unknown, state: unknown) => void;
      normalize?: (
        p: unknown,
        assets: unknown,
        fallbackCat: string,
        cache: unknown
      ) => {
        categoryId?: string;
        variants: Record<string, unknown>[];
      };
      [key: string]: unknown;
    } = {
      ASSETS_MAP: {},
      Array,
      Object,
      Map,
      String,
      Boolean,
    };
    vm.runInNewContext(
      `${buildHostBootstrapProductSnippet()}\nglobalThis.remember = rememberEnrichedProducts; globalThis.normalize = normalizeHostBootstrapProduct;`,
      ctx
    );
    if (
      typeof ctx.remember !== 'function' ||
      typeof ctx.normalize !== 'function'
    ) {
      throw new Error('Expected product snippet helpers');
    }

    const cache = new Map();
    ctx.remember(cache, {
      products: [
        {
          id: 'p1',
          slug: 'iphone-16-pro',
          categorySlug: 'smartphones',
          categoryId: 'cat_smartphones',
          brand: 'Apple',
          condition: 'New',
          shortSpecs: 'OLED 120Hz',
          priceNgn: 1800000,
          inStock: true,
          variants: [
            {
              id: 'v1',
              sku: 'OGA-16-128',
              label: '128GB / Obsidian',
              storage: '128GB',
              color: 'Obsidian',
              priceNgn: 1800000,
              inStock: true,
            },
            {
              id: 'v2',
              sku: 'OGA-16-256',
              label: '256GB / Titanium',
              storage: '256GB',
              color: 'Titanium',
              priceNgn: 1950000,
              inStock: true,
            },
          ],
        },
      ],
    });

    // Narrow host bootstrap with per-variant price/availability updates:
    const mergedNarrow = ctx.normalize(
      {
        id: 'p1',
        slug: 'iphone-16-pro',
        name: 'iPhone 16 Pro',
        price: 1750000,
        available: true,
        variants: [
          {
            id: 'v1',
            label: '128GB / Obsidian',
            price: 1750000,
            available: false,
          },
          {
            id: 'v2',
            label: '256GB / Titanium',
            price: 1900000,
            available: true,
          },
        ],
      },
      {},
      '',
      cache
    );
    expect(mergedNarrow.categoryId).toBe('cat_smartphones');
    expect(mergedNarrow.variants).toEqual([
      expect.objectContaining({
        id: 'v1',
        sku: 'OGA-16-128',
        storage: '128GB',
        color: 'Obsidian',
        price: 1750000,
        priceNgn: 1750000,
        available: false,
        inStock: false,
      }),
      expect.objectContaining({
        id: 'v2',
        sku: 'OGA-16-256',
        storage: '256GB',
        color: 'Titanium',
        price: 1900000,
        priceNgn: 1900000,
        available: true,
        inStock: true,
      }),
    ]);

    // Narrow host bootstrap with empty variants[] preserves cached variants and propagates out-of-stock:
    const mergedEmptyVars = ctx.normalize(
      {
        id: 'p1',
        slug: 'iphone-16-pro',
        name: 'iPhone 16 Pro',
        price: 1750000,
        available: false,
        variants: [],
      },
      {},
      '',
      cache
    );
    expect(mergedEmptyVars.variants).toHaveLength(2);
    expect(mergedEmptyVars.variants[0]).toMatchObject({
      id: 'v1',
      sku: 'OGA-16-128',
      storage: '128GB',
      color: 'Obsidian',
      available: false,
      inStock: false,
    });
  });
});
