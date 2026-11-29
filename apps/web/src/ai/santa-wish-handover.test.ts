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
    catalogNames = undefined as string[] | undefined,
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
    ...(catalogNames ? { catalogNames } : {}),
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

describe('bugfix: Santa never agrees a sale without a checked cart line', () => {
  it.each([
    "Deal — it's yours",
    'Sold! You can have it.',
  ])('hands over %s even with no money and a complete history', (reply) => {
    expect(handedOver(decide(reply, { shopper: ['yes'] }))).toBe(true);
  });

  it('hands over "Deal" after "I offer 50 for the phone"', () => {
    const result = decide('Lovely, little one!', {
      shopper: ['I offer 50 for the phone', 'yes'],
    });
    expect(handedOver(result)).toBe(true);
    expect(result.handover).toMatchObject({ shopperOffer: 50 });
  });

  it.each([
    ['I can offer you 80', 80],
    ["I'm offering 75", 75],
    ['I can only spend up to 60', 60],
    ['I will give you 40', 40],
    ["I've got 45", 45],
    ['my budget: 90', 90],
    ['50 is my budget', 50],
  ])('tells the team the offer in "%s"', (message, shopperOffer) => {
    expect(decide('x', { shopper: [message] }).handover).toMatchObject({
      shopperOffer,
    });
  });

  it('never sends words about the store costs', () => {
    expect(
      handedOver(
        decide("I can't go lower; that is below our cost", {
          shopper: ['Can you make it cheaper?'],
        })
      )
    ).toBe(true);
  });
});

describe('bugfix: a listed model number is not money', () => {
  const catalogNames = ['Nokia 3310 Classic', 'ASUS RTX 4090 OC'];

  it.each([
    'Santa, I want a Nokia 3310',
    'I wish for an RTX 4090',
  ])('keeps Santa words for %s', (message) => {
    expect(
      decide('Lovely choice!', { shopper: [message], catalogNames })
    ).toEqual({ reply: 'Lovely choice!', offers: [] });
  });

  it('lets Santa name the model', () => {
    const reply = 'The Nokia 3310 is a lovely wish!';
    expect(decide(reply, { catalogNames })).toEqual({ reply, offers: [] });
  });

  it('still reads a real offer beside the model number', () => {
    const result = decide('x', {
      shopper: ['Nokia 3310 for 20000'],
      catalogNames,
    });
    expect(result.handover).toMatchObject({ shopperOffer: 20000 });
  });

  it('never reports the model number as the offer', () => {
    const result = decide('x', {
      shopper: ['I have 50k for the Nokia 3310'],
      catalogNames,
    });
    expect(result.handover?.shopperOffer).toBe(50000);
  });
});

describe('bugfix: amounts the team note must not guess', () => {
  it('never sends a written-out price beside a checked cart line', () => {
    expect(
      handedOver(
        decide('Yours for fifty!', { offers: [offer('Demo Phone X', 98000)] })
      )
    ).toBe(true);
  });

  it('reports no offer when one message has different amounts', () => {
    const result = decide('x', {
      shopper: ['70k for one phone and 80k for the other'],
    });
    expect(handedOver(result)).toBe(true);
    expect(result.handover?.shopperOffer).toBeUndefined();
  });
});

describe('bugfix: nothing beside the store price can contradict it', () => {
  const offers = [offer('Demo Phone 15', 98000)];

  it.each([
    "You'll save 50!",
    'It is half price for you!',
    'I knocked a little off the price.',
  ])('hands over a savings claim: %s', (reply) => {
    expect(handedOver(decide(reply, { offers }))).toBe(true);
  });

  it.each([
    'Wish granted, that is 50 better!',
    'Wish granted, you keep twenty!',
    'Your wish is granted, half of it was kindness!',
  ])('keeps the offer but swaps in store words for %s', (reply) => {
    expect(decide(reply, { offers })).toEqual({
      reply: 'Ho ho ho! Your wish is granted.',
      offers,
    });
  });

  it.each([
    'Your Demo Phone 15 wish is granted!',
    'The 15 is a lovely choice, with 128GB!',
    'Granted in time for Christmas 2026!',
  ])('keeps Santa own words: %s', (reply) => {
    expect(decide(reply, { offers })).toEqual({ reply, offers });
  });
});

describe('bugfix: a refused amount is not the shopper offer', () => {
  it.each([
    "Santa, I won't pay 70k for Demo Phone X",
    'I will not pay 70k',
    '70k is too much for me',
  ])('reports no offer for "%s"', (message) => {
    const result = decide('x', { shopper: [message] });
    expect(handedOver(result)).toBe(true);
    expect(result.handover?.shopperOffer).toBeUndefined();
  });
});
