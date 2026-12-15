import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { describe, expect, it } from 'vitest';
import {
  buildFooterCategoryLinks,
  MAX_FOOTER_CATEGORY_LINKS,
} from './build-footer-category-links';

describe('buildFooterCategoryLinks (direct module)', () => {
  it('returns an empty array when navigationCategories is null, empty, or maxLinks <= 0', () => {
    expect(buildFooterCategoryLinks(null)).toEqual([]);
    expect(buildFooterCategoryLinks(undefined)).toEqual([]);
    expect(buildFooterCategoryLinks([])).toEqual([]);
    expect(
      buildFooterCategoryLinks(
        [{ name: 'Smartphones', slug: 'smartphones' }],
        0
      )
    ).toEqual([]);
  });

  it('normalizes legacy category aliases, prefers canonical labels on duplicate normalized paths, and blocks reserved routes', () => {
    const links = buildFooterCategoryLinks(
      [
        { name: 'Phones', slug: 'phones' },
        { name: 'Smartphones', slug: 'smartphones' },
        { name: 'Checkout Collision', slug: 'checkout' },
        { name: 'Admin Collision', slug: 'admin' },
        { name: 'Traversal', slug: '../evil' },
        { name: ' Gaming ', slug: ' gaming ' },
      ],
      undefined,
      OGABASSEY_MERCHANT_ID
    );

    expect(links).toEqual([
      ['Smartphones', '/smartphones'],
      ['Gaming', '/gaming'],
    ]);
  });

  it('caps output at MAX_FOOTER_CATEGORY_LINKS by default and honors custom maxLinks', () => {
    const categories = Array.from({ length: 14 }, (_, index) => ({
      name: `Category ${index + 1}`,
      slug: `category-${index + 1}`,
    }));

    expect(buildFooterCategoryLinks(categories)).toHaveLength(
      MAX_FOOTER_CATEGORY_LINKS
    );
    expect(buildFooterCategoryLinks(categories, 4)).toHaveLength(4);
  });
});

it('does not invent a canonical category absent from tenant navigation', () => {
  expect(
    buildFooterCategoryLinks(
      [{ name: 'Phones', slug: 'phones' }],
      undefined,
      'other'
    )
  ).toEqual([['Phones', '/phones']]);
});
