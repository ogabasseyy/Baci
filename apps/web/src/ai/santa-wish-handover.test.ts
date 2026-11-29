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

describe('a wish with no checked price gets the store line, never Santa words', () => {
  it.each([
    'Your wish is granted, my dear!',
    'Yours for ₦50,000!',
    "I'll get an elf to look at your wish",
    'An elf can help you with this',
    'You can pay with Paystack!',
    'I can do GH₵700',
    '',
  ])('never sends "%s"', (reply) => {
    expect(decide(reply)).toEqual({ reply: SANTA_NEUTRAL_REPLY, offers: [] });
  });
});

describe('bugfix: short offers asked as a question reach a person', () => {
  it.each([
    ['Can you do 700?', 700],
    ['Would you take 700?', 700],
    ['could u accept 65', 65],
    ['Do you take 700 for it?', 700],
    ['will you do it at fifty', undefined],
  ])('hands over "%s"', (message, shopperOffer) => {
    const result = decide('Granted!', { shopper: [message] });
    expect(handedOver(result)).toBe(true);
    expect(result.handover?.shopperOffer).toBe(shopperOffer);
  });

  it.each([
    'Can you do something for my mum?',
    'Would you take my wish to the North Pole?',
  ])('does not read "%s" as money', (message) => {
    expect(decide('x', { shopper: [message] }).handover).toBeUndefined();
  });
});

describe('a shopper asking about a discount or paying in parts reaches a person', () => {
  it.each([
    'Can you make it cheaper?',
    'Can I pay in instalments?',
    'Any discount for Christmas?',
  ])('hands over "%s"', (message) => {
    expect(
      handedOver(decide('Lovely!', { shopper: [message, 'thank you'] }))
    ).toBe(true);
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
      reply: SANTA_NEUTRAL_REPLY,
      offers: [],
    });
  });

  it.each([
    'Your wish is granted!',
    "That's 15 for you",
    'You save ₦2,000!',
    "You'll save 50!",
    'It is half price for you!',
    'Yours for fifty!',
    'You can split the payment over three weeks.',
    '',
  ])('shows only the store line beside a checked price, not "%s"', (reply) => {
    const offers = [offer('Demo Phone 15', 98000)];
    expect(
      decide(reply, { offers, shopper: ['I can pay 98k for Demo Phone 15'] })
    ).toEqual({ reply: 'Ho ho ho! Your wish is granted.', offers });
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

describe('bugfix: the team is told short offers', () => {
  it('after "I offer 50 for the phone"', () => {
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
});

describe('bugfix: a listed model number is not money', () => {
  const catalogNames = ['Nokia 3310 Classic', 'ASUS RTX 4090 OC'];

  it.each([
    'Santa, I want a Nokia 3310',
    'I wish for an RTX 4090',
  ])('reads no money in %s', (message) => {
    expect(
      decide('Lovely choice!', { shopper: [message], catalogNames })
    ).toEqual({ reply: SANTA_NEUTRAL_REPLY, offers: [] });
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
  it('reports no offer when one message has different amounts', () => {
    const result = decide('x', {
      shopper: ['70k for one phone and 80k for the other'],
    });
    expect(handedOver(result)).toBe(true);
    expect(result.handover?.shopperOffer).toBeUndefined();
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

describe('bugfix: an earlier chat that cannot be read in full', () => {
  it('goes to a person rather than guessing', () => {
    expect(
      handedOver(decide('x', { shopper: ['yes'], historyComplete: false }))
    ).toBe(true);
  });

  it('still sends a checked price', () => {
    const offers = [offer('Demo Phone X', 98000)];
    expect(decide('x', { offers, historyComplete: false }).offers).toEqual(
      offers
    );
  });
});

describe('bugfix: small written offers reach a person', () => {
  it.each([
    'My budget is five',
    'I offer five',
    'Would you take five?',
    'can you do nine for it',
  ])('hands over "%s"', (message) => {
    expect(handedOver(decide('x', { shopper: [message] }))).toBe(true);
  });

  it('does not read "I can offer one prayer" as money', () => {
    expect(
      decide('x', { shopper: ['I can offer one prayer'] }).handover
    ).toBeUndefined();
  });
});

describe('bugfix: counted things are not money', () => {
  it.each([
    'I wish a hundred books could reach the school',
    'A thousand candles for grandma',
  ])('keeps "%s" with Santa', (message) => {
    expect(decide('x', { shopper: [message] }).handover).toBeUndefined();
  });

  it.each([
    'I have a hundred bucks',
    'a thousand is my budget',
  ])('still hands over "%s"', (message) => {
    expect(handedOver(decide('x', { shopper: [message] }))).toBe(true);
  });
});
