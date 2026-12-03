import { describe, expect, it } from 'vitest';
import {
  containsSantaMoneyTalk,
  mentionsSantaDealTerms,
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

describe('bugfix: short offer and budget amounts are money', () => {
  it.each([
    'I offer 50 for the phone',
    'My budget is 50',
    'my budget: 90',
    'I can offer you 80',
    "I'm offering 75",
    'I can only spend up to 60',
    'I will give you 40',
    'I only have 50',
    "I've got 45",
    '50 is my budget',
  ])('flags %s', (text) => {
    expect(containsSantaMoneyTalk(text)).toBe(true);
  });

  it.each([
    'I have 2 kids',
    'I offer my love to my 3 children',
    'Give my 2 children a lovely Christmas',
    'Let me offer you 2 options',
  ])('leaves %s alone', (text) => {
    expect(containsSantaMoneyTalk(text)).toBe(false);
  });
});

describe('bugfix: written-out amounts are money', () => {
  it.each([
    'Yours for fifty!',
    'The price is one',
    'Yours for five, little one',
    'The price is twenty-five',
    'It costs seven',
    'I offer fifty for the phone',
    'My budget is ninety',
    'Pay just forty',
  ])('flags %s', (text) => {
    expect(containsSantaMoneyTalk(text)).toBe(true);
  });

  it.each([
    'I wish for one thing: health for my family',
    'A gift for two of your children',
    'I have loved you for twenty years',
    'I have loved you for twenty-five years',
    'I have loved you for twenty five years',
    'Santa has been busy for ten days',
    'Wishing for nine happy reindeer',
  ])('leaves %s alone', (text) => {
    expect(containsSantaMoneyTalk(text)).toBe(false);
  });
});

describe('bugfix: scale words that only count are not money', () => {
  it.each([
    'I wish a million children could receive gifts',
    'A thousand thanks, Santa',
    'I have wished it a hundred times',
  ])('leaves %s alone', (text) => {
    expect(containsSantaMoneyTalk(text)).toBe(false);
  });

  it.each(['I have a million', 'about three grand'])('flags %s', (text) => {
    expect(containsSantaMoneyTalk(text)).toBe(true);
  });
});

describe('model qualifiers and non-money percentages', () => {
  it.each([
    'Santa, I want the iPhone 15 PRO',
    'I wish for a PS5 PRO',
    'Santa, I wish my mum could feel 100% healthy again',
    'I am 100 percent sure I want a bike',
    'My phone battery dies when 5% remains. I wish for a new one',
  ])('reads no money in "%s"', (message) => {
    expect(containsSantaMoneyTalk(message)).toBe(false);
  });

  it.each([
    'Santa, 10% off please',
    'Can I get a 5 percent discount?',
    'Remove 5% from the price',
    '5% abeg',
    'I will pay 50% now',
    'It is 50 CHF',
    'I have CNY 300',
  ])('still reads money in "%s"', (message) => {
    expect(containsSantaMoneyTalk(message)).toBe(true);
  });
});
