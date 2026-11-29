import { describe, expect, it, vi } from 'vitest';

vi.mock('@/ai/chat-santa-offers', () => ({
  SANTA_NO_DEAL_REPLY: 'NO DEAL',
  SANTA_GRANTED_FALLBACK_TEXT: 'Ho ho ho! Your wish is granted.',
}));

import {
  decideSantaWishReply,
  SANTA_ELF_HANDOVER_REPLY,
} from './santa-wish-handover';

const offer = (name: string, grantedPrice: number) => ({
  productId: name,
  slug: 'demo',
  name,
  catalogPrice: 100000,
  grantedPrice,
  currency: 'NGN',
});
const decide = (
  reply: string,
  offers = [offer('Demo Phone X', 98000)],
  shopperMessage = 'I can pay 70k for Demo Phone X'
) =>
  decideSantaWishReply({
    verified: { reply, offers, dropped: false },
    shopperMessage,
    currency: 'NGN',
  });

describe('decideSantaWishReply sends checked words', () => {
  it('fills each product with its own checked price', () => {
    const result = decide(
      'Phone A is {{PRICE:Phone A}} and Phone B is {{PRICE:Phone B}}!',
      [offer('Phone A', 98000), offer('Phone B', 49000)]
    );
    expect(result.reply).toBe('Phone A is ₦98,000 and Phone B is ₦49,000!');
    expect(result.offers).toHaveLength(2);
    expect(result.handover).toBeUndefined();
  });

  it.each([
    'Wish granted for the iPhone 15 128GB, my dear!',
    'Your wish for a happier 2027 is granted!',
    'Sending love to you and your 2 kids this Christmas.',
  ])('keeps an ordinary wish: %s', (reply) => {
    expect(
      decide(reply, [], 'Santa, here is my wish').handover
    ).toBeUndefined();
  });

  it('uses the fixed grant words when Santa wrote none', () => {
    expect(decide('').reply).toBe('Ho ho ho! Your wish is granted.');
  });

  it('keeps the store refusal for a dropped grant', () => {
    expect(
      decideSantaWishReply({
        verified: { reply: 'NO DEAL', offers: [], dropped: true },
        shopperMessage: '',
        currency: 'NGN',
      })
    ).toEqual({ reply: 'NO DEAL', offers: [] });
  });
});

describe('bugfix: unchecked Santa money words reached the shopper', () => {
  it.each([
    'Wish granted at ₦50,000!',
    'Deal, you can have it for fourteen thousand naira',
    'Deal, it is yours for 50k!',
    'I can take 2% off for you',
    'Yes, you can pay in three installments.',
    'I will give you a discount!',
    'Granted at {{PRICE:Some Other Phone}}!',
  ])('passes it to an elf instead: %s', (reply) => {
    const result = decide(reply);
    expect(result.reply).toBe(SANTA_ELF_HANDOVER_REPLY);
    expect(result.offers).toEqual([]);
    expect(result.handover).toMatchObject({
      currency: 'NGN',
      productName: 'Demo Phone X',
      shopperOffer: 70000,
      checkedPrice: 98000,
      catalogPrice: 100000,
    });
  });

  it('never repeats the unchecked words to the shopper', () => {
    expect(decide('Yours for ₦1!').reply).not.toContain('₦1');
  });

  it('hands over a reply with no product, without one', () => {
    const result = decide('Fine, ₦50,000 it is!', [], 'Santa please, 50k');
    expect(result.handover).toEqual({
      reason: "Santa's reply mentioned money the store did not check",
      currency: 'NGN',
      shopperOffer: 50000,
    });
  });
});

describe('a team request goes to an elf', () => {
  it('tells the shopper an elf will pick it up and gives the team the wish', () => {
    const result = decideSantaWishReply({
      verified: {
        reply: 'The team will definitely approve!',
        offers: [],
        dropped: false,
        teamRequest: {
          productName: 'Demo Phone X',
          offeredPrice: 70000,
          catalogPrice: 100000,
          currency: 'NGN',
        },
      },
      shopperMessage: 'yes please',
      currency: 'NGN',
    });
    expect(result).toEqual({
      reply: SANTA_ELF_HANDOVER_REPLY,
      offers: [],
      handover: {
        reason: 'the shopper asked Santa to check a lower price with the team',
        currency: 'NGN',
        productName: 'Demo Phone X',
        shopperOffer: 70000,
        catalogPrice: 100000,
      },
    });
  });
});

describe('bugfix: the handover tied the shopper offer to the wrong product', () => {
  it('names the product the shopper priced', () => {
    const result = decide(
      'Yours for ₦50,000!',
      [offer('iPhone 15', 98000), offer('Galaxy S24', 90000)],
      'I can pay 70k for Galaxy S24'
    );
    expect(result.handover).toMatchObject({
      productName: 'Galaxy S24',
      checkedPrice: 90000,
      shopperOffer: 70000,
    });
  });

  it('names no product when it is not clear which one', () => {
    const result = decide(
      'Yours for ₦50,000!',
      [offer('iPhone 15', 98000), offer('Galaxy S24', 90000)],
      'I can pay 70k'
    );
    expect(result.handover?.productName).toBeUndefined();
    expect(result.handover?.shopperOffer).toBe(70000);
  });

  it('passes a spoken team promise with no checked request to a person', () => {
    const result = decide("I'll ask the team and someone will reply here.", []);
    expect(result.reply).toBe(SANTA_ELF_HANDOVER_REPLY);
    expect(result.handover?.reason).toMatch(/person/);
  });
});

describe('bugfix: Codex round 11', () => {
  it.each([
    "Deal, it's yours!",
    'Your wish is granted!',
  ])('hands over a price-free acceptance of a money offer: %s', (reply) => {
    const result = decide(reply, [], 'I can pay 50k for Demo Phone X');
    expect(result.reply).toBe(SANTA_ELF_HANDOVER_REPLY);
    expect(result.handover?.reason).toMatch(/accepted/);
  });

  it('keeps "your wish is granted" for a wish with no money offer', () => {
    const result = decide(
      'Your wish is granted!',
      [],
      'I wish my mum gets well'
    );
    expect(result.handover).toBeUndefined();
  });

  it('never summarises a foreign-currency amount as a store offer', () => {
    const result = decide(
      'You can pay with Paystack!',
      [],
      '$700 for the iPhone 15'
    );
    expect(result.handover?.shopperOffer).toBeUndefined();
  });
});
