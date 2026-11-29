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
