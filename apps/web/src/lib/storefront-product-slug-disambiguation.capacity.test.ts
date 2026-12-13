import { describe, expect, it } from 'vitest';
import { getSeoProductName } from './storefront-product-slug-disambiguation';

describe('getSeoProductName capacity pairs', () => {
  it.each([
    ['Oppo A6 Pro 4G (8GB/256GB)', 'oppo-a6-pro-4g-8gb256gb'],
    ['Oppo A6 Pro 5G (8 GB / 256 GB)', 'oppo-a6-pro-5g-8gb256gb'],
    ['Notebook 16GB/1TB', 'notebook-16gb1tb'],
  ])('does not append a compact copy of the capacity pair in %s', (name, slug) => {
    expect(getSeoProductName({ name, slug })).toBe(name);
  });

  it('keeps a useful suffix after a represented pair', () => {
    expect(
      getSeoProductName({
        name: 'Phone (8GB/256GB)',
        slug: 'phone-8gb256gb-blue',
      })
    ).toBe('Phone (8GB/256GB) Blue');
  });

  it.each([
    'phone-8gb128gb',
    'phone-256gb8gb',
  ])('preserves a different capacity pair in %s', (slug) => {
    expect(getSeoProductName({ name: 'Phone (8GB/256GB)', slug })).toBe(
      `Phone (8GB/256GB) ${slug.slice(6)}`
    );
  });
});
