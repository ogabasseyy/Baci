import { describe, expect, it } from 'vitest';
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

  it.each([
    { brands: [], label: 'no brands' },
    { brands: ['Apple', 'Phone, Pro'], label: 'separator' },
  ])('rejects $label', ({ brands }) => {
    expect(() => buildBrandAuthorityProductFilter(brands)).toThrow(
      'Invalid brand authority filter'
    );
  });
});
