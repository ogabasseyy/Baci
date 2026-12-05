import { santaWishOfferReplySchema } from '@baci/shared/lib/santa-wish-offer';
import { describe, expect, it } from 'vitest';
import { offerWithinSantaTerms } from '@/lib/chatwoot/santa-price-terms';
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

  it('accepts the exact fractional price the server issues over JSON', () => {
    const terms = {
      ...offer,
      catalogPrice: 99.99,
      maxDiscountPercentage: 2,
    };
    const verified = offerWithinSantaTerms(terms, 98.4201, 'NGN');
    expect(verified?.grantedPrice).toBe(98.43);
    const roundTripped = santaWishOfferReplySchema.parse(
      JSON.parse(
        JSON.stringify({
          reply: 'Santa’s price for Phone is ₦98.43.',
          offers: [{ ...verified, expiresAt: offer.expiresAt }],
        })
      )
    ).offers[0];
    expect(
      canAddSantaOffer(
        roundTripped,
        { ...product, price: 99.99 },
        1,
        false,
        'NGN'
      )
    ).toBe(true);
  });

  it('rejects a quoted amount that would change when converted to kobo', () => {
    expect(
      canAddSantaOffer(
        { ...offer, grantedPrice: 98.001 },
        product,
        1,
        false,
        'NGN'
      )
    ).toBe(false);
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
