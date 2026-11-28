import { describe, expect, it } from 'vitest';
import { chatSantaOfferSchema } from '@/schemas/chat-santa-offer';
import { offerWithinSantaTerms, santaMinorUnits } from './santa-price-terms';

const terms = {
  productId: 'p-1',
  slug: 'demo-phone-x',
  name: 'Demo Phone X',
  catalogPrice: 99.99,
  maxDiscountPercentage: 2,
};

describe('santaMinorUnits', () => {
  it.each([
    [98000, 9_800_000],
    [97.99, 9799],
    [97.9902, 9800],
    [0, 0],
  ])('rounds %s up to %s', (price, minor) => {
    expect(santaMinorUnits(price)).toBe(minor);
  });
});

describe('offerWithinSantaTerms', () => {
  it('shows and charges the same rounded price', () => {
    expect(offerWithinSantaTerms(terms, 97.9902, 'NGN')).toEqual({
      productId: 'p-1',
      slug: 'demo-phone-x',
      name: 'Demo Phone X',
      catalogPrice: 99.99,
      grantedPrice: 98,
      currency: 'NGN',
    });
  });

  it('keeps a very long product name readable by redemption', () => {
    const offer = offerWithinSantaTerms(
      { ...terms, name: 'x'.repeat(500) },
      99,
      'NGN'
    );

    expect(chatSantaOfferSchema.safeParse(offer).success).toBe(true);
  });

  it.each([
    ['below the discount limit', 97],
    ['above the catalog price', 100],
  ])('refuses a price %s', (_name, price) => {
    expect(offerWithinSantaTerms(terms, price, 'NGN')).toBeNull();
  });
});
