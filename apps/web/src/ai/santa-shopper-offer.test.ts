import { describe, expect, it } from 'vitest';
import { shopperAmounts, shopperOfferedAmount } from './santa-shopper-offer';

describe('shopperAmounts', () => {
  it.each([
    ['I can pay 70,000', 70000],
    ['₦70000 is my budget', 70000],
    ['my offer is 70k', 70000],
    ['₦70k', 70000],
    ['NGN 70k please', 70000],
    ['naira 70k', 70000],
    ['I can give 50 for it', 50],
  ])('reads %s', (message, amount) => {
    expect(shopperAmounts(message)).toContain(amount);
  });

  it('does not read model numbers or sizes', () => {
    expect(shopperAmounts('Ask about the iPhone 13', 'iPhone 13')).toEqual([]);
    expect(shopperAmounts('I want the iPhone 15 128GB')).toEqual([]);
    expect(shopperAmounts('Demo Phone X has a 5000 mAh battery')).toEqual([]);
  });
});

describe('shopperOfferedAmount', () => {
  it('accepts an offer made for this product', () => {
    expect(
      shopperOfferedAmount(['70k for the iphone 15'], 70000, 'iPhone 15')
    ).toBe(true);
  });

  it('refuses an offer the shopper made for another product', () => {
    expect(
      shopperOfferedAmount(
        ['70k for the Galaxy S24', 'Please ask the team about the iPhone 15'],
        70000,
        'iPhone 15'
      )
    ).toBe(false);
  });

  it('refuses a number that is only the model', () => {
    expect(
      shopperOfferedAmount(['Please ask about the iPhone 13'], 13, 'iPhone 13')
    ).toBe(false);
  });

  it('refuses an offer for a related model with another number', () => {
    expect(
      shopperOfferedAmount(['70k for the iPhone 16'], 70000, 'iPhone 15')
    ).toBe(false);
  });

  it('ignores an offer in another currency', () => {
    expect(
      shopperOfferedAmount(
        ['$700 for the iPhone 15; please ask the team'],
        700,
        'iPhone 15',
        'NGN'
      )
    ).toBe(false);
    expect(
      shopperOfferedAmount(['₦700 for the iPhone 15'], 700, 'iPhone 15', 'NGN')
    ).toBe(true);
  });

  it('needs the distinguishing words of an unnumbered name', () => {
    expect(
      shopperOfferedAmount(['70k for the MacBook Pro'], 70000, 'MacBook Air')
    ).toBe(false);
    expect(
      shopperOfferedAmount(
        ['70k for the iphone 15 pro max'],
        70000,
        'Apple iPhone 15 Pro Max 256GB'
      )
    ).toBe(true);
  });

  it('does not read a reordered model number as an offer', () => {
    expect(
      shopperOfferedAmount(
        ['Please ask the team about the 105 Nokia'],
        105,
        'Nokia 105'
      )
    ).toBe(false);
  });

  it.each([
    '700 rand',
    '700 dirhams',
    '700 rupees',
    '700 yen',
    '700 shillings',
  ])('ignores an offer in %s', (amount) => {
    expect(
      shopperOfferedAmount(
        [`${amount} for the iPhone 15; please ask the team`],
        700,
        'iPhone 15',
        'NGN'
      )
    ).toBe(false);
  });
});
