import { expect, it } from 'vitest';
import { isStorefrontProductSlugSegment } from './is-storefront-product-slug-segment';

it.each([
  'phone.2',
  'série-5',
  '手机_128',
])('accepts a decoded product segment %s', (slug) => {
  expect(isStorefrontProductSlugSegment(slug)).toBe(true);
});

it.each([
  '',
  '.',
  '..',
  'a..b',
  'a/b',
  'a%2fb',
  'a?b',
  'a#b',
])('rejects an unsafe product segment %s', (slug) => {
  expect(isStorefrontProductSlugSegment(slug)).toBe(false);
});
