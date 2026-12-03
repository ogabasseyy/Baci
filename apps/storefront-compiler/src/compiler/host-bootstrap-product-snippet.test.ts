import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildHostBootstrapProductSnippet } from './host-bootstrap-product-snippet';

describe('host-bootstrap-product-snippet', () => {
  it('merges live host variants, drops deleted variants when live variants[] is empty, and attaches generated asset IDs to URL-only products', () => {
    const ctx: {
      remember?: (cache: unknown, state: unknown) => void;
      normalize?: (
        p: unknown,
        assets: Record<string, string>,
        fallbackCat: string,
        cache: unknown
      ) => {
        categoryId?: string;
        requiresVariant?: boolean;
        image: { assetId: string; alt: string } | null;
        variants: Record<string, unknown>[];
      };
      [key: string]: unknown;
    } = {
      ASSETS_MAP: {},
      Array,
      Object,
      Map,
      Set,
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

    // URL-only enriched product constructs image: { assetId, alt } and installs URL in assetsTarget
    const assetsTarget: Record<string, string> = {};
    const urlOnly = ctx.normalize(
      {
        id: 'p_url',
        slug: 'pixel-9-pro',
        name: 'Pixel 9 Pro',
        priceNgn: 1350000,
        inStock: true,
        imageUrl: 'https://cdn.usebaci.com/pixel-9-pro.webp',
        imageAlt: 'Pixel 9 Pro Front',
        variants: [],
      },
      assetsTarget,
      'smartphones',
      new Map()
    );
    expect(assetsTarget['catalog-product-p_url']).toBe(
      'https://cdn.usebaci.com/pixel-9-pro.webp'
    );
    expect(urlOnly.image).toEqual({
      assetId: 'catalog-product-p_url',
      alt: 'Pixel 9 Pro Front',
    });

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
          requiresVariant: true,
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

    // Authoritative empty variants: [] drops cached variants and clears stale requiresVariant:
    const authoritativeEmpty = ctx.normalize(
      {
        id: 'p1',
        slug: 'iphone-16-pro',
        name: 'iPhone 16 Pro',
        price: 1750000,
        available: true,
        variants: [],
      },
      {},
      '',
      cache
    );
    expect(authoritativeEmpty.variants).toEqual([]);
    expect(authoritativeEmpty.requiresVariant).toBe(false);

    // Partial update omitting variants (variants: undefined) reuses cached variants and propagates out-of-stock:
    const omittedVars = ctx.normalize(
      {
        id: 'p1',
        slug: 'iphone-16-pro',
        name: 'iPhone 16 Pro',
        price: 1750000,
        available: false,
      },
      {},
      '',
      cache
    );
    expect(omittedVars.variants).toHaveLength(2);
    expect(omittedVars.variants[0]).toMatchObject({
      id: 'v1',
      sku: 'OGA-16-128',
      available: false,
      inStock: false,
    });

    // Explicit empty sku: '' and categoryId: '' during normalization clear cached identifiers before omitting:
    const clearedIds = ctx.normalize(
      {
        id: 'p1',
        slug: 'iphone-16-pro',
        sku: '',
        categoryId: '',
        name: 'iPhone 16 Pro',
        price: 1700000,
        available: true,
        variants: [],
      },
      {},
      '',
      cache
    );
    expect(clearedIds.categoryId).toBeUndefined();
    const subsequentNarrow = ctx.normalize(
      {
        id: 'p1',
        slug: 'iphone-16-pro',
        name: 'iPhone 16 Pro',
        price: 1700000,
        available: true,
        variants: [],
      },
      {},
      '',
      cache
    );
    expect(subsequentNarrow.categoryId).toBeUndefined();

    // Accepted newer worker enrichment clearing brand, condition, and shortSpecs to '' removes stale cached metadata:
    ctx.remember(cache, {
      products: [
        {
          id: 'p1',
          slug: 'iphone-16-pro',
          brand: '',
          condition: '',
          shortSpecs: '',
          priceNgn: 1750000,
          inStock: true,
          variants: [],
        },
      ],
    });
    const afterClearedMetadata = ctx.normalize(
      {
        id: 'p1',
        slug: 'iphone-16-pro',
        name: 'iPhone 16 Pro',
        price: 1700000,
        available: true,
        variants: [],
      },
      {},
      '',
      cache
    );
    expect(afterClearedMetadata).toMatchObject({
      brand: '',
      condition: '',
      shortSpecs: '',
    });
  });
});
