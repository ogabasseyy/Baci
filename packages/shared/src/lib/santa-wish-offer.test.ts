import { describe, expect, it } from 'vitest';
import {
  checkedSantaOfferSchema,
  SANTA_MAX_OFFER_NAME_LENGTH,
  SANTA_MAX_OFFERS,
  santaWishOfferReplySchema,
} from './santa-wish-offer';

const checkedOffer = {
  productId: 'p-1',
  slug: 'test-phone',
  name: 'Test Phone',
  catalogPrice: 100000,
  grantedPrice: 98500.25,
  currency: 'NGN',
};
const wishOffer = {
  ...checkedOffer,
  expiresAt: '2026-12-26T00:00:00.000Z',
};
const reply = "Santa's price for Test Phone is ₦98,500.25.";

describe('checked Santa offer schema', () => {
  it('preserves fractional amounts and permits a zero granted price', () => {
    expect(checkedSantaOfferSchema.parse(checkedOffer)).toEqual(checkedOffer);
    expect(
      checkedSantaOfferSchema.safeParse({ ...checkedOffer, grantedPrice: 0 })
        .success
    ).toBe(true);
  });

  it.each([
    { catalogPrice: 0 },
    { catalogPrice: -1 },
    { catalogPrice: Number.POSITIVE_INFINITY },
    { grantedPrice: -0.01 },
    { grantedPrice: Number.NaN },
    { grantedPrice: '100' },
    { productId: '' },
    { slug: '' },
    { name: '' },
    { currency: '' },
    { currency: 'ABCDEFGHI' },
  ])('rejects malformed offer fields %o', (patch) => {
    expect(
      checkedSantaOfferSchema.safeParse({ ...checkedOffer, ...patch }).success
    ).toBe(false);
  });

  it('accepts the exact name limit but rejects one extra character', () => {
    const name = 'a'.repeat(SANTA_MAX_OFFER_NAME_LENGTH);
    expect(
      checkedSantaOfferSchema.safeParse({ ...checkedOffer, name }).success
    ).toBe(true);
    expect(
      checkedSantaOfferSchema.safeParse({ ...checkedOffer, name: `${name}a` })
        .success
    ).toBe(false);
  });
});

describe('Santa wish offer reply schema', () => {
  it('accepts a reply without an offer and a reply at the exact offer limit', () => {
    expect(
      santaWishOfferReplySchema.safeParse({ reply, offers: [] }).success
    ).toBe(true);
    const offers = Array.from({ length: SANTA_MAX_OFFERS }, (_, index) => ({
      ...wishOffer,
      productId: `p-${index}`,
    }));
    expect(santaWishOfferReplySchema.parse({ reply, offers })).toEqual({
      reply,
      offers,
    });
    expect(
      santaWishOfferReplySchema.safeParse({
        reply,
        offers: [...offers, wishOffer],
      }).success
    ).toBe(false);
  });

  it.each([
    undefined,
    '',
    '2026-12-26',
    'tomorrow',
    1798243200000,
  ])('requires an ISO timestamp for expiry, rejecting %s', (expiresAt) => {
    expect(
      santaWishOfferReplySchema.safeParse({
        reply,
        offers: [{ ...wishOffer, expiresAt }],
      }).success
    ).toBe(false);
  });

  it('requires a non-empty visible reply', () => {
    expect(
      santaWishOfferReplySchema.safeParse({ reply: '', offers: [wishOffer] })
        .success
    ).toBe(false);
  });
});

it('retains server-issued offer IDs and rejects malformed references', () => {
  const issued = {
    ...wishOffer,
    santaOfferId: '0ca52fe3-69a3-45d1-9183-5ee2a6ff19b0',
  };
  expect(
    santaWishOfferReplySchema.parse({ reply, offers: [issued] }).offers
  ).toEqual([issued]);
  expect(
    santaWishOfferReplySchema.safeParse({
      reply,
      offers: [{ ...issued, santaOfferId: 'bogus' }],
    }).success
  ).toBe(false);
});
