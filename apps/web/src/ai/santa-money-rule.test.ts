import { describe, expect, it } from 'vitest';
import {
  containsSantaMoneyTalk,
  santaWordsNeedAPerson,
} from './santa-money-rule';

describe('containsSantaMoneyTalk', () => {
  it.each([
    'Wish granted: yours for ₦50,000!',
    'Deal at NGN 50000',
    'You can have it for fifty thousand naira.',
    'Deal, you can have it for fourteen thousand naira',
    'It is yours for 50k',
    'Only $40 for you',
    'I can take 2% off',
    'two percent off, just for you',
    'Pay 70000 and it is yours',
    'Pay 98,000 now',
    'A million thanks, and yours for a hundred',
    'That is about three grand',
    'Deal, yours for 50',
    'Yours for 500, little one!',
    'Yours for 2027!',
    'Deal, yours for 50 CAD',
    'Only 20 AED',
    'It costs 75 for you',
    'Only {{PRICE:Nokia 105}}k',
    'Just {{PRICE:Nokia 105}} thousand!',
    'The price is 50',
    'Your price: 50',
    'The cost will be just 75!',
  ])('flags money talk: %s', (text) => {
    expect(containsSantaMoneyTalk(text)).toBe(true);
  });

  it.each([
    'The iPhone 15 128GB is a lovely phone!',
    'Galaxy S24 Ultra 256 GB with a 5000 mAh battery',
    'Laptop Air 2022 is a fine choice',
    'Your wish for a happier 2027 is granted, my dear!',
    'Santa sends love to your 2 kids',
    'The iPhone 13 is lovely for your 3 children',
    'A 5000 mAh battery for long calls',
    'Your wish for {{PRICE:Demo Phone X}} is granted!',
    'Ho ho ho! Tell me more about your wish.',
  ])('leaves non-money text alone: %s', (text) => {
    expect(containsSantaMoneyTalk(text)).toBe(false);
  });
});

describe('santaWordsNeedAPerson', () => {
  it.each([
    'You can pay with Paystack!',
    'Ask on Chatwoot',
    "I'll ask the team and someone will reply here.",
    'Let me check with my elves and get back to you.',
  ])('flags %s', (text) => {
    expect(santaWordsNeedAPerson(text)).toBe(true);
  });

  it.each([
    'Ho ho ho! Merry Christmas to you and your family.',
    'Tell me more about your wish!',
  ])('leaves %s alone', (text) => {
    expect(santaWordsNeedAPerson(text)).toBe(false);
  });
});
