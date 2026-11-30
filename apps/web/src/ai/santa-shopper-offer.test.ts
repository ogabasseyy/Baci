import { describe, expect, it } from 'vitest';
import { shopperAmounts, withoutForeignAmounts } from './santa-shopper-offer';

describe('shopperAmounts', () => {
  it.each([
    ['I can pay 70,000', 70000],
    ['₦70000 is my budget', 70000],
    ['my offer is 70k', 70000],
    ['₦70k', 70000],
    ['NGN 70k please', 70000],
    ['I can give 50 for it', 50],
    ['I offer $50', 50],
  ])('reads %s', (message, amount) => {
    expect(shopperAmounts(message)).toContain(amount);
  });

  it.each([
    ['Ask about the iPhone 13', 'iPhone 13'],
    ['the 105 Nokia please', 'Nokia 105'],
    ['I want the iPhone 15 128GB', ''],
    ['Demo Phone X has a 5000 mAh battery', ''],
    ['I want it for Christmas 2026', ''],
  ])('reads no offer in %s', (message, productName) => {
    expect(shopperAmounts(message, productName)).toEqual([]);
  });
});

describe('withoutForeignAmounts', () => {
  it.each([
    '$700 for it',
    '700 rand for it',
    '700 dirhams',
    '700 rupees',
    '700 yen',
    '700 shillings',
    'USD 700',
  ])('removes %s on a naira store', (message) => {
    expect(shopperAmounts(withoutForeignAmounts(message, 'NGN'))).toEqual([]);
  });

  it('keeps the store currency', () => {
    expect(shopperAmounts(withoutForeignAmounts('₦700 for it', 'NGN'))).toEqual(
      [700]
    );
    expect(shopperAmounts(withoutForeignAmounts('$50 for it', 'USD'))).toEqual([
      50,
    ]);
  });
});

describe('bugfix: currency words written before the number', () => {
  it.each([
    'dollars 700 for Demo Phone X',
    'euros 500 please',
  ])('is not an NGN offer: %s', (message) => {
    expect(
      shopperAmounts(withoutForeignAmounts(message, 'NGN'), 'Demo Phone X')
    ).toEqual([]);
  });
});

describe('bugfix: symbols, suffixes and model-number offers', () => {
  it.each([
    '700$ for Demo Phone X',
    '700 € for it',
    '$2m for it',
    'GH₵700 for it',
  ])('is not an NGN offer: %s', (message) => {
    expect(
      shopperAmounts(withoutForeignAmounts(message, 'NGN'), 'Demo Phone X')
    ).toEqual([]);
  });

  it('keeps a store-currency amount after a bare number', () => {
    expect(
      shopperAmounts(withoutForeignAmounts('qty 2 ₦500 each', 'NGN'))
    ).toEqual([500]);
  });

  it.each([
    ['I offer ₦2m for Demo Phone X', 2_000_000],
    ['₦1.5 million', 1_500_000],
    ['NGN 3mn', 3_000_000],
    ['₦1bn', 1_000_000_000],
    ['GH₵700', 700],
  ])('reads the whole amount in "%s"', (message, amount) => {
    expect(shopperAmounts(message, 'Demo Phone X')).toEqual([amount]);
  });

  it('does not report the digits of an unmarked "500m"', () => {
    expect(shopperAmounts('a 500m cable')).toEqual([]);
  });

  it.each([
    'I offer $15 for iPhone 15',
    'I will pay 15 for the iPhone 15',
  ])('keeps an offer equal to the model number: %s', (message) => {
    expect(shopperAmounts(message, 'iPhone 15')).toEqual([15]);
  });
});

describe('bugfix: dot thousands separators are not read as decimals', () => {
  it.each([
    '€70.000 for Demo Phone X',
    'I offer €1.250.000,50',
    'my budget is 70.000.',
  ])('reports no amount for "%s"', (message) => {
    expect(shopperAmounts(message, 'Demo Phone X')).toEqual([]);
  });

  it('still reads a decimal', () => {
    expect(shopperAmounts('$70.50 for it')).toEqual([70.5]);
  });
});

describe('bugfix: prefixed dollar signs are their own currency', () => {
  it.each([
    ['I offer CA$50', 'CAD'],
    ['A$50 for Demo Phone X', 'AUD'],
    ['US$50', 'USD'],
  ])('keeps "%s" on a %s store', (message, currency) => {
    expect(
      shopperAmounts(withoutForeignAmounts(message, currency), 'Demo Phone X')
    ).toEqual([50]);
  });

  it('drops a Canadian amount on a US store', () => {
    expect(shopperAmounts(withoutForeignAmounts('CA$50', 'USD'))).toEqual([]);
  });
});

describe('written scale words in offers', () => {
  it.each([
    ['I offer 2 million', 2_000_000],
    ['My budget is 70 thousand', 70_000],
    ['2 million is my offer', 2_000_000],
    ['I fit do 700 thousand', 700_000],
    ['I can pay 1.5 million', 1_500_000],
  ])('reads the whole amount in "%s"', (message, amount) => {
    expect(shopperAmounts(message)).toEqual([amount]);
  });
});
