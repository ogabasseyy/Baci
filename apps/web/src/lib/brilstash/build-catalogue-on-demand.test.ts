import { describe, expect, it } from 'vitest';
import { buildBrilStashCatalogue } from './build-catalogue';
import { catalogueFixture } from './build-catalogue.test-fixture';

const { base, context } = catalogueFixture;

function buildWithCapacity(units: number) {
  return buildBrilStashCatalogue(
    context,
    [
      {
        ...base,
        kind: 'product',
        id: 'phone',
        productUrl: 'https://shop.example.invalid/phone',
        condition: 'new',
        inventory: { kind: 'on-demand', units },
      },
    ],
    new Map([['product:phone', 'listing-phone']]),
    new Map([['phones', 'Test category']])
  );
}

describe('BrilStash on-demand inventory', () => {
  it('advertises the approved capacity of 100 units', () => {
    const { products, rejected } = buildWithCapacity(100);
    expect(rejected).toEqual([]);
    expect(products.map((product) => product.stock_quantity)).toEqual([100]);
  });

  it.each([99, 101])('rejects an unapproved capacity of %i units', (units) => {
    expect(buildWithCapacity(units)).toEqual({
      products: [],
      rejected: [{ sourceRef: 'product:phone', code: 'unavailable_stock' }],
    });
  });
});
