import { describe, expect, it, vi } from 'vitest';

vi.mock('@/ai/chat-santa-offers', () => ({
  SANTA_GRANTED_FALLBACK_TEXT: 'Ho ho ho! Your wish is granted.',
}));

import {
  decideSantaWishReply,
  SANTA_ELF_HANDOVER_REPLY,
  SANTA_NEUTRAL_REPLY,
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
  {
    offers = [] as ReturnType<typeof offer>[],
    shopper = ['Santa, here is my wish'],
    historyComplete = true,
    dropped = false,
    askedTeam = false,
    productHint = undefined as string | undefined,
  } = {}
) =>
  decideSantaWishReply({
    verified: {
      reply,
      offers,
      dropped,
      ...(askedTeam ? { askedTeam } : {}),
      ...(productHint ? { productHint } : {}),
    },
    shopperMessages: shopper,
    historyComplete,
    currency: 'NGN',
  });
const handedOver = (result: ReturnType<typeof decide>) =>
  result.reply === SANTA_ELF_HANDOVER_REPLY && result.offers.length === 0;

describe('a wish with no money keeps Santa words', () => {
  it.each([
    'Your wish is granted, my dear!',
    'Wish granted for the iPhone 15 128GB!',
    'Sending love to you and your 2 kids this Christmas.',
  ])('sends %s', (reply) => {
    expect(decide(reply)).toEqual({ reply, offers: [] });
  });

  it.each([
    'Yours for ₦50,000!',
    'Deal, it is yours for 50k!',
    'You can split the payment over three weeks.',
    'You can pay with Paystack!',
    "I'll ask the team and someone will reply here.",
  ])('still never sends unsafe words: %s', (reply) => {
    expect(handedOver(decide(reply))).toBe(true);
  });

  it('uses the neutral line when Santa wrote nothing', () => {
    expect(decide('').reply).toBe(SANTA_NEUTRAL_REPLY);
  });
});

describe('bugfix: the stricter rule judges the whole chat for money', () => {
  it('hands over "Deal, it\'s yours" after "50k" in an earlier turn', () => {
    const result = decide("Deal, it's yours!", {
      shopper: ['I can pay 50k for Demo Phone X', 'yes'],
    });
    expect(handedOver(result)).toBe(true);
    expect(result.handover).toMatchObject({ shopperOffer: 50000 });
  });

  it.each([
    'Ho ho ho! Merry Christmas!',
    'That offer is too low, little one.',
  ])('hands over any Santa words once money was mentioned: %s', (reply) => {
    expect(
      handedOver(decide(reply, { shopper: ['My budget is ₦40,000'] }))
    ).toBe(true);
  });

  it.each([
    'I want the iPhone 15 128GB',
    'Christmas 2026 is coming',
    'The Galaxy S24 Ultra 256 GB please',
  ])('does not count model names, sizes or years as money: %s', (message) => {
    expect(decide('Lovely choice!', { shopper: [message] })).toEqual({
      reply: 'Lovely choice!',
      offers: [],
    });
  });

  it('keeps Santa words beside a checked cart line', () => {
    const result = decide('Your wish is granted!', {
      offers: [offer('Demo Phone X', 98000)],
      shopper: ['I can pay 98k for Demo Phone X'],
    });
    expect(result).toEqual({
      reply: 'Your wish is granted!',
      offers: [offer('Demo Phone X', 98000)],
    });
  });

  it('hands over a checked grant whose words type money', () => {
    const result = decide('You save ₦2,000!', {
      offers: [offer('Demo Phone X', 98000)],
    });
    expect(result.handover).toMatchObject({
      productName: 'Demo Phone X',
      checkedPrice: 98000,
      catalogPrice: 100000,
    });
  });

  it('hands over a refused grant or an ASK_TEAM line, with the product', () => {
    expect(
      decide('x', { dropped: true, productHint: 'Demo Phone X' }).handover
    ).toMatchObject({ productName: 'Demo Phone X' });
    expect(handedOver(decide('x', { askedTeam: true }))).toBe(true);
  });

  it('never reads a foreign or year amount as the shopper offer', () => {
    expect(
      decide('x', { shopper: ['$700 for the iPhone 15'] }).handover
        ?.shopperOffer
    ).toBeUndefined();
  });
});

describe('an unknown earlier chat fails closed without handing over every wish', () => {
  it('hands over acceptance words when history is incomplete', () => {
    const result = decide("Deal, it's yours!", {
      shopper: ['yes'],
      historyComplete: false,
    });
    expect(handedOver(result)).toBe(true);
  });

  it('still sends a warm reply with no acceptance words', () => {
    expect(
      decide('Merry Christmas to your family!', {
        shopper: ['thank you'],
        historyComplete: false,
      }).handover
    ).toBeUndefined();
  });
});

describe('bugfix: the team note paired an earlier offer with another product', () => {
  it('names the product without an offer made in an earlier message', () => {
    const result = decide('x', {
      dropped: true,
      productHint: 'Phone B',
      shopper: ['70k for Phone A', 'what about Phone B?'],
    });
    expect(result.handover).toMatchObject({ productName: 'Phone B' });
    expect(result.handover?.shopperOffer).toBeUndefined();
  });

  it('keeps an offer made in the current message beside the product', () => {
    const result = decide('x', {
      dropped: true,
      productHint: 'Phone B',
      shopper: ['hello', '60k for Phone B'],
    });
    expect(result.handover).toMatchObject({
      productName: 'Phone B',
      shopperOffer: 60000,
    });
  });
});
