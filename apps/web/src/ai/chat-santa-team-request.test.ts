import { describe, expect, it } from 'vitest';
import {
  parseSantaTeamRequests,
  shopperAskedForTeam,
  stripSantaTeamRequests,
  teamRequestFromTerms,
} from './chat-santa-team-request';

const terms = {
  productId: 'p-1',
  slug: 'demo-phone-x',
  name: 'Demo Phone X',
  catalogPrice: 100000,
  maxDiscountPercentage: 2,
};

describe('parseSantaTeamRequests', () => {
  it('reads the product and offer, with separators and a currency', () => {
    const text =
      'Let me ask the elves! ACTION:ASK_TEAM|PRODUCT:Demo Phone X|PRICE:70,000 NGN.';
    expect(parseSantaTeamRequests(text)).toEqual([
      { productName: 'Demo Phone X', price: 70000, currency: 'NGN' },
    ]);
    expect(stripSantaTeamRequests(text)).toBe('Let me ask the elves!');
  });

  it('does not read a negative offer', () => {
    expect(
      parseSantaTeamRequests('ACTION:ASK_TEAM|PRODUCT:Demo Phone X|PRICE:-5')
    ).toEqual([]);
  });
});

describe('teamRequestFromTerms', () => {
  it('describes a real offer below what Santa may approve', () => {
    expect(teamRequestFromTerms(terms, 70000, 'NGN')).toEqual({
      productName: 'Demo Phone X',
      offeredPrice: 70000,
      catalogPrice: 100000,
      currency: 'NGN',
    });
  });

  it.each([
    0,
    -1,
    Number.NaN,
    98000, // at the 2% floor: Santa grants it itself
    99000,
    100000,
    150000,
  ])('refuses an offer of %s', (price) => {
    expect(teamRequestFromTerms(terms, price, 'NGN')).toBeNull();
  });

  it('accepts just under the floor', () => {
    expect(teamRequestFromTerms(terms, 97999, 'NGN')?.offeredPrice).toBe(97999);
  });
});

describe('bugfix: consent and offers read from the wrong words', () => {
  it.each([
    "Please don't ask the team",
    'No need to check with anyone',
    'Do not involve a person, thanks',
    "I didn't ask the team",
    "You can't ask anyone",
    "won't check with your boss",
  ])('is not consent: %s', (message) => {
    expect(shopperAskedForTeam(message)).toBe(false);
  });

  it.each([
    'Yes please',
    'ok ask your boss',
    'please check with the team',
  ])('is consent: %s', (message) => {
    expect(shopperAskedForTeam(message)).toBe(true);
  });
});
