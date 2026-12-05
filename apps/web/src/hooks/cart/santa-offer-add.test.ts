import { describe, expect, it } from 'vitest';
import { canAddSantaOffer } from './santa-offer-add';

const offer = {
  productId: 'demo-phone',
  slug: 'phone',
  name: 'Phone',
  catalogPrice: 100,
  grantedPrice: 98,
  currency: 'NGN',
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
};
const product = {
  id: offer.productId,
  slug: offer.slug,
  price: offer.catalogPrice,
  manage_stock: true,
  stock: 1,
  max_discount_percentage: 2,
};

describe('canAddSantaOffer', () => {
  it('accepts one new unit at the exact catalog discount ceiling', () => {
    expect(canAddSantaOffer(offer, product, 1, false, 'NGN')).toBe(true);
  });

  it.each([
    { slug: 'another-phone' },
    { stock: 0 },
    { max_discount_percentage: 1 },
    { max_discount_percentage: undefined },
  ])('rejects a quote against different current product terms (%o)', (terms) => {
    expect(
      canAddSantaOffer(offer, { ...product, ...terms }, 1, false, 'NGN')
    ).toBe(false);
  });

  it.each([
    'USD',
    null,
    undefined,
    '',
  ])('rejects the quote when the cart currency is %s', (currency) => {
    expect(canAddSantaOffer(offer, product, 1, false, currency)).toBe(false);
  });
});
