import { describe, expect, it } from 'vitest';
import { brandAuthorityTaxonomy } from './brand-authority-taxonomy';
import { buildBrandAuthorityProductFilter } from './build-brand-authority-product-filter';

describe('buildBrandAuthorityProductFilter', () => {
  it('keeps internal spaces in a single literal brand', () => {
    expect(buildBrandAuthorityProductFilter([' PlayStation Studios '])).toEqual(
      {
        parentFilter: 'is_parent.eq.true,parent_product_id.is.null',
        singleBrand: 'PlayStation Studios',
      }
    );
  });

  it('requires a parent match for every brand alias', () => {
    expect(buildBrandAuthorityProductFilter([' Apple ', ' iPhone '])).toEqual({
      parentFilter: [
        'and(is_parent.eq.true,brand.ilike.Apple)',
        'and(parent_product_id.is.null,brand.ilike.Apple)',
        'and(is_parent.eq.true,brand.ilike.iPhone)',
        'and(parent_product_id.is.null,brand.ilike.iPhone)',
      ].join(','),
      singleBrand: null,
    });
  });

  it('rejects an empty brand list', () => {
    expect(() => buildBrandAuthorityProductFilter([])).toThrow(
      'Invalid brand authority filter'
    );
  });

  it('accepts every current taxonomy brand and alias', () => {
    for (const category of brandAuthorityTaxonomy.getSupportedCategories()) {
      for (const entry of brandAuthorityTaxonomy.getEntries(category)) {
        expect(() =>
          buildBrandAuthorityProductFilter(
            brandAuthorityTaxonomy.getBrandQueryValues(entry)
          )
        ).not.toThrow();
      }
    }
  });

  it.each([
    ',',
    '.',
    ':',
    '(',
    ')',
    '*',
    '%',
    '_',
    '"',
    '\\',
    '!',
    '/',
    '=',
    ';',
  ])('rejects %j in a brand or alias', (character) => {
    const value = `Phone${character}Pro`;
    expect(() => buildBrandAuthorityProductFilter([value])).toThrow(
      'Invalid brand authority filter'
    );
    expect(() => buildBrandAuthorityProductFilter(['Apple', value])).toThrow(
      'Invalid brand authority filter'
    );
  });
});
