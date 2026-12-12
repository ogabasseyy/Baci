import { describe, expect, it } from 'vitest';
import { isBlogSmartphoneProductPath } from './is-blog-smartphone-product-path';

describe('isBlogSmartphoneProductPath', () => {
  it.each([
    '/smartphones/phone-one',
    '/smartphones/tecno-spark-40-5g/',
    '/smartphones/compare-edition',
  ])('accepts one product slug at %s', (path) => {
    expect(isBlogSmartphoneProductPath(path)).toBe(true);
  });

  it.each([
    '/smartphones/compare',
    '/smartphones/compare/',
    '/smartphones',
    '/smartphones/',
    '/smartphones/brands/tecno',
    '/smartphones/phone-one//',
    '/laptops/phone-one',
    '/smartphones/phone-one?ref=source',
    '/smartphones/phone-one#details',
    '/smartphones/phone%2Fone',
    'https://ogabassey.com/smartphones/phone-one',
    '',
  ])('excludes non-product paths and unsanitized destinations at %s', (path) => {
    expect(isBlogSmartphoneProductPath(path)).toBe(false);
  });
});
