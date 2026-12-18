import { expect, it } from 'vitest';
import {
  isPublicShoppingText as eligible,
  publicQuestionProjection,
} from './is-public-shopping-text';

it('limits the pilot to public product vocabulary and rejects unknown text, including personal locations', () => {
  for (const q of [
    'Is that exact one still available?',
    'iPhone 15 pro max white',
    'iPhone 15 Pro Max',
    'Apple Watch Series 9',
    'How much is an iPhone 11?',
    'Compare the iPhone 12 and iPhone 13 for photos. Which should I buy?',
    'Is the yellow 256 GB used one in stock?',
    'What about purple 512GB?',
    'Any red flags to look for?',
  ])
    expect(eligible(q), q).toBe(true);
  for (const q of [
    'Do you have an iPhone 11 for Ada Lovelace at 12 Adeola Odeku Lagos?',
    'iPhone 11, Chijioke 44 Akpan',
    'Will Green iPhone 11',
    'iPhone 11 Apple White',
    'Apple White iPhone 11',
    'will green iphone 11',
    'max white iphone 11',
    'iphone 11 will green',
    'i am will green looking for iphone',
    "i'm max white i want an iphone",
    'iPhone 11 Max White',
    'Show iPhone 11 for Will Green',
    'I want an iPhone for max white',
    'Send iPhone to Rose Green',
    'iPhone 11 x@x.ng',
    'iPhone 11 +2348001112233',
    'iPhone 11 for 080 234 5678',
  ])
    expect(eligible(q), q).toBe(false);
});
it('handles natural contractions and public catalogue categories', () => {
  for (const text of [
    "I'm looking for an iPhone",
    'I don’t want a used phone',
    "What's the price of Tecno phones?",
    'Do you have Infinix, Xiaomi or laptops?',
  ])
    expect(eligible(text), text).toBe(true);
});
it('does not count explicit storage capacities as contact digits across a comparison', () => {
  expect(eligible('Compare iPhone 11 256GB and iPhone 12 256GB')).toBe(true);
  expect(eligible('Compare iPhone 11 256 GB vs iPhone 12 512 GB')).toBe(true);
  expect(eligible('iPhone 11 256GB 08 01 23 45 67 8')).toBe(false);
  expect(eligible('iPhone 08 01 23 45 128 GB')).toBe(false);
});
it('treats a colour as public product vocabulary even when it can also be a name', () => {
  expect(eligible('iphone 11 max white')).toBe(true);
  expect(eligible('coral iphone 11')).toBe(true);
  expect(eligible('iphone 11 for coral')).toBe(false);
});
it('retains labelled shopping amounts while masking unlabelled identifiers', async () => {
  const { publicQuestionProjection } = await import(
    './is-public-shopping-text'
  );
  expect(publicQuestionProjection('under ₦300,000')).toBe('under ₦300,000');
  expect(publicQuestionProjection('phone 123456')).not.toContain('123456');
});

it('preserves complete monetary tokens without forwarding arbitrary prefixes', () => {
  expect(publicQuestionProjection('ngn 300000 NGN400000 ₦500,000 1.5m')).toBe(
    'ngn 300000 NGN400000 ₦500,000 1.5m'
  );
  expect(publicQuestionProjection('ngnshopper42')).toBe('…');
});

it('retains negative requirements', () => {
  expect(publicQuestionProjection('I cannot use a used phone.')).toContain(
    'cannot use a used phone'
  );
});
