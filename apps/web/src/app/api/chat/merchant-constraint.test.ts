import { describe, expect, it } from 'vitest';
import { merchantConstraint, merchantRefinements } from './merchant-constraint';

describe('merchant catalogue constraints', () => {
  it('keeps the full article even if its name contains a supported device', () => {
    const matches = merchantConstraint('iPhone 13 replacement screen');
    expect(
      matches({ brand: 'Apple', category: 'Phones', name: 'Apple iPhone 13' })
    ).toBe(false);
    expect(
      matches({
        brand: null,
        category: 'Accessories',
        name: 'OEM iPhone 13 replacement screen',
      })
    ).toBe(true);
  });
  it('does not treat an accessory as a matching device', () => {
    expect(
      merchantConstraint('iPhone 13')({
        brand: null,
        category: 'Accessories',
        name: 'iPhone 13 replacement screen',
      })
    ).toBe(false);
  });
  it('requires every requested merchant axis on the same option', () => {
    const { matchesAttributes } = merchantRefinements(
      'in size 41 width wide',
      'NGN',
      true
    );
    expect(matchesAttributes?.({ Size: '41', Width: 'Wide' })).toBe(true);
    expect(matchesAttributes?.({ Size: '41', Width: 'Narrow' })).toBe(false);
    expect(matchesAttributes?.({ Width: 'Wide' })).toBe(false);
  });
});
it('uses the same merchant identity for a sanitized query and the original listing', async () => {
  const { merchantSearchTerms } = await import('./fast-catalog-intent');
  const verify = merchantConstraint(
    merchantSearchTerms("How much is Levi's 501?", 'NGN')
  );
  expect(verify({ brand: null, name: "Levi's 501", category: 'Jeans' })).toBe(
    true
  );
  expect(verify({ brand: null, name: "Levi's 502", category: 'Jeans' })).toBe(
    false
  );
});

it.each([
  'Cotton shirt size M width wide',
  'Cotton shirt width wide size M',
  'Cotton shirt size M width wide fit loose',
])('retrieves the parent of %s and checks all axes on one offer', async (query) => {
  const { parentSearchTerms } = await import('./merchant-constraint');
  const terms = parentSearchTerms(query);
  expect(terms.map((t) => t.toLowerCase())).toContain('cotton shirt');
  expect(terms.length).toBeLessThanOrEqual(3);
  const matches = merchantConstraint(query);
  const parent = { brand: null, category: 'Shirts', name: 'Cotton shirt' };
  const attributes = { Size: 'M', Width: 'Wide', Fit: 'Loose' };
  expect(matches(parent, attributes)).toBe(true);
  expect(matches(parent, { ...attributes, Size: 'S' })).toBe(false);
  expect(matches(parent, { ...attributes, Width: 'Narrow' })).toBe(false);
});

it.each([
  ['Color Printer', 'Color', 'Black', 'White'],
  ['Travel Size Kit', 'Size', 'M', 'L'],
  ['Storage Box', 'Storage', '32GB', '64GB'],
])('binds %s as the parent identity before checking a separate %s option', (name, key, value, other) => {
  const parent = { name, brand: null, category: null };
  const attrs = { [key]: value };
  expect(merchantConstraint(name)(parent, attrs)).toBe(true);
  expect(merchantConstraint(`${name} ${key} ${value}`)(parent, attrs)).toBe(
    true
  );
  expect(merchantConstraint(`${name} ${key} ${other}`)(parent, attrs)).toBe(
    false
  );
  expect(
    merchantConstraint(`${name} ${key} ${other} ${key} ${value}`)(parent, attrs)
  ).toBe(false);
});

it.each([
  'Hoodie',
  'Cotton Shirt',
  'Summer Cotton Shirt',
])('discovers %s without assuming that an option value is one word', async (name) => {
  const { parentSearchTerms } = await import('./merchant-constraint');
  const query = `${name} size extra large`;
  const terms = parentSearchTerms(query);
  expect(terms.map((term) => term.toLowerCase())).toContain(name.toLowerCase());
  expect(terms.length).toBeLessThanOrEqual(3);
  const matches = merchantConstraint(query);
  const parent = { brand: null, category: 'Clothing', name };
  expect(matches(parent, { Size: 'Extra Large' })).toBe(true);
  expect(matches(parent, { Size: 'Large' })).toBe(false);
});
