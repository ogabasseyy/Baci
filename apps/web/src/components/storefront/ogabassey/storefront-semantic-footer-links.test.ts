import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { describe, expect, it } from 'vitest';
import type { MerchantData } from '@/hooks/merchant/types';
import {
  buildFooterCategoryLinks,
  buildSemanticFooterFallbackLinks,
  MAX_FOOTER_CATEGORY_LINKS,
} from './storefront-semantic-footer-links';

function createMerchant(overrides: Partial<MerchantData> = {}): MerchantData {
  return {
    business_name: 'Ogabassey',
    business_type: 'electronics',
    id: 'merchant-1',
    user_id: 'owner-1',
    ...overrides,
  };
}

describe('buildFooterCategoryLinks', () => {
  it('returns an empty list when navigationCategories is missing or empty (multi-tenant safe)', () => {
    expect(buildFooterCategoryLinks(undefined)).toEqual([]);
    expect(buildFooterCategoryLinks(null)).toEqual([]);
    expect(buildFooterCategoryLinks([])).toEqual([]);
  });

  it('preserves non-electronics merchant categories without leaking Ogabassey defaults', () => {
    const links = buildFooterCategoryLinks([
      { name: ' Silk Dresses ', slug: 'silk-dresses' },
      { name: 'Handbags', slug: 'handbags' },
    ]);

    expect(links).toEqual([
      ['Silk Dresses', '/silk-dresses'],
      ['Handbags', '/handbags'],
    ]);
  });

  it('normalizes legacy category aliases and prefers canonical category labels when deduplicating', () => {
    const aliasFirst = buildFooterCategoryLinks(
      [
        { name: 'Phones', slug: 'phones' },
        { name: 'Smartphones', slug: 'smartphones' },
        { name: 'Laptop', slug: 'laptop' },
        { name: 'Accesories', slug: 'accesories' },
      ],
      undefined,
      OGABASSEY_MERCHANT_ID
    );

    expect(aliasFirst).toEqual([
      ['Smartphones', '/smartphones'],
      ['Laptop', '/laptops'],
      ['Accesories', '/accessories'],
    ]);

    const canonicalFirst = buildFooterCategoryLinks(
      [
        { name: 'Smartphones', slug: 'smartphones' },
        { name: 'Phones', slug: 'phone' },
      ],
      undefined,
      OGABASSEY_MERCHANT_ID
    );

    expect(canonicalFirst).toEqual([['Smartphones', '/smartphones']]);
  });

  it('rejects malformed slugs, traversal attempts, and reserved static storefront route collisions', () => {
    const links = buildFooterCategoryLinks([
      { name: '   ', slug: 'smartphones' },
      { name: 'Empty Slug', slug: '   ' },
      { name: 'Protocol Relative', slug: '//evil.com' },
      { name: 'Traversal', slug: '../admin' },
      { name: 'Multi Segment', slug: 'smartphones/apple' },
      { name: 'Query Injection', slug: 'smartphones?sort=asc' },
      { name: 'Overlong', slug: 'a'.repeat(81) },
      { name: 'All Products Duplicate', slug: 'products' },
      { name: 'Repairs Duplicate', slug: 'repairs' },
      { name: 'Returns Policy Collision', slug: 'returns' },
      { name: 'Checkout Collision', slug: 'checkout' },
      { name: 'Legacy Category Root', slug: 'category' },
      { name: 'Legacy Product Category Root', slug: 'product-category' },
      { name: 'Custom Domain Feeds', slug: 'feeds' },
      { name: 'OpenGraph Image Metadata Route', slug: 'opengraph-image' },
      { name: 'Gaming', slug: 'gaming' },
    ]);

    expect(links).toEqual([['Gaming', '/gaming']]);
  });

  it('bounds category links to MAX_FOOTER_CATEGORY_LINKS (10) so top money categories stay concentrated', () => {
    const twelveCategories = [
      { name: 'Smartphones', slug: 'smartphones' },
      { name: 'Laptops', slug: 'laptops' },
      { name: 'Tablets', slug: 'tablets' },
      { name: 'Gaming', slug: 'gaming' },
      { name: 'Wearables', slug: 'wearables' },
      { name: 'Audio', slug: 'audio' },
      { name: 'Smart TVs', slug: 'smart-tvs' },
      { name: 'Monitors', slug: 'monitors' },
      { name: 'Printers', slug: 'printers' },
      { name: 'Accessories', slug: 'accessories' },
      { name: 'Desktops', slug: 'desktops' },
      { name: 'General', slug: 'general' },
    ];

    const links = buildFooterCategoryLinks(twelveCategories);

    expect(links).toHaveLength(MAX_FOOTER_CATEGORY_LINKS);
    expect(links.map(([, path]) => path)).toEqual([
      '/smartphones',
      '/laptops',
      '/tablets',
      '/gaming',
      '/wearables',
      '/audio',
      '/smart-tvs',
      '/monitors',
      '/printers',
      '/accessories',
    ]);
    expect(buildFooterCategoryLinks(twelveCategories, 0)).toEqual([]);
  });
});

describe('buildSemanticFooterFallbackLinks', () => {
  it('returns the core semantic footer links without policy links when merchant is undefined', () => {
    const links = buildSemanticFooterFallbackLinks('/ogabassey', undefined);

    expect(links).toEqual([
      ['About Us', '/about'],
      ['All Products', '/products'],
      ['Swap / Trade-in', '/swap'],
      ['IMEI Checker', '/imei-check'],
      ['Repairs', '/repairs'],
      ['For Business', '/business'],
      ['Blog', '/blog'],
      ['Track Order', '/track-order'],
      ['Contact Us', '/contact'],
      ['FAQ', '/faq'],
      ['Terms of Service', '/terms'],
      ['Privacy Policy', '/privacy'],
    ]);
  });

  it('appends publishable Returns, Shipping, and Warranty links before Terms and Privacy', () => {
    const merchant = createMerchant({
      trust_profile: {
        return_policy: { summary: '7-day return window for unopened items.' },
        shipping_policy: { summary: 'Same-day Lagos delivery.' },
        warranty_policy: { summary: '12-month manufacturer warranty.' },
      },
    });

    const links = buildSemanticFooterFallbackLinks(' /ogabassey/ ', merchant);

    expect(links.slice(9)).toEqual([
      ['FAQ', '/faq'],
      ['Returns', '/returns'],
      ['Shipping', '/shipping'],
      ['Warranty', '/warranty'],
      ['Terms of Service', '/terms'],
      ['Privacy Policy', '/privacy'],
    ]);
  });

  it('includes only policies that have publishable content and handles root basePath', () => {
    const merchant = createMerchant({
      trust_profile: {
        return_policy: { summary: '   ' },
        shipping_policy: { regions: ['Lagos'] },
        warranty_policy: null,
      },
    });

    const links = buildSemanticFooterFallbackLinks('/', merchant);
    const paths = links.map(([, path]) => path);

    expect(paths).toContain('/shipping');
    expect(paths).not.toContain('/returns');
    expect(paths).not.toContain('/warranty');
  });
});
