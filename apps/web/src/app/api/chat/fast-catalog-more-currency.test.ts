import { describe, expect, it } from 'vitest';
import { interpretFastCatalogIntent } from './fast-catalog-intent';

const categories = [{ id: 'phones', name: 'Smartphones', slug: 'smartphones' }];

describe('catalog continuation currencies', () => {
  it('clarifies an unsupported currency even when it is part of a continuation', () => {
    expect(
      interpretFastCatalogIntent(
        ['Show Samsung phones under 500k', 'More under 500 USD'],
        categories,
        'NGN'
      )
    ).toMatchObject({ kind: 'clarify', reason: 'currency' });
  });

  it.each([
    ['More under GBP 400', 'more-results'],
    ['More under ₦400,000', 'currency'],
  ])('interprets %s against the currency of the verified store', (question, reason) => {
    expect(
      interpretFastCatalogIntent(
        ['Show Samsung phones under GBP 500', question],
        categories,
        'GBP'
      )
    ).toMatchObject({ kind: 'clarify', reason });
  });
});
