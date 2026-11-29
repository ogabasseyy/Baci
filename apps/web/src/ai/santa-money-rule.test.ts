import { describe, expect, it } from 'vitest';
import {
  containsSantaMoneyTalk,
  mentionsSantaDealTerms,
  santaNamesOutsideCompany,
  santaPromisesAPerson,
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
    'Ho ho ho! Tell me more about your wish.',
  ])('leaves non-money text alone: %s', (text) => {
    expect(containsSantaMoneyTalk(text)).toBe(false);
  });
});

describe('outside names and person promises', () => {
  it.each([
    'You can pay with Paystack!',
    'Ask on Chatwoot',
    "I'll ask the team and someone will reply here.",
    'Let me check with my elves and get back to you.',
  ])('flags %s', (text) => {
    expect(santaNamesOutsideCompany(text) || santaPromisesAPerson(text)).toBe(
      true
    );
  });

  it.each([
    'Ho ho ho! Merry Christmas to you and your family.',
    'Tell me more about your wish!',
  ])('leaves %s alone', (text) => {
    expect(santaNamesOutsideCompany(text) || santaPromisesAPerson(text)).toBe(
      false
    );
  });
});

describe('bugfix: Codex last round on money wording', () => {
  it.each([
    'Deal, yours for 2m',
    'Only 1.5bn for you',
    'Yours for 3mn!',
    'It is 2 mil, little one',
    'Just 40K, my dear',
  ])('counts other money shorthands as money: %s', (text) => {
    expect(containsSantaMoneyTalk(text)).toBe(true);
  });

  it.each([
    "It's free, my dear!",
    'This one is free of charge.',
    'No charge for you this Christmas!',
    'It is on the house!',
    "It won't cost you a thing.",
    'It costs nothing.',
    'Yours at no cost!',
    'Free delivery for you!',
    'Take it for free!',
  ])('treats a free-of-charge promise as a deal: %s', (text) => {
    expect(mentionsSantaDealTerms(text)).toBe(true);
  });

  it.each([
    'The iPhone 15 128GB is lovely',
    'It has 5G and an M2 chip',
    'Feel free to tell me more!',
    'You are free to choose any colour.',
    'A 2 metre cable? Merry Christmas!',
  ])('leaves %s alone', (text) => {
    expect(containsSantaMoneyTalk(text) || mentionsSantaDealTerms(text)).toBe(
      false
    );
  });
});
