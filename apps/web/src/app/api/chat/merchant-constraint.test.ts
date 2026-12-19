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
        name: 'iPhone 13 replacement screen',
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
