import { expect, it } from 'vitest';
import { resolvePhoneIntent } from './ogabassey-phone-intent';

const user = (content: string) => ({ role: 'user' as const, content });

it.each([
  'Compare it with iPhone 16 256GB',
  'Compare iPhone 16 256GB with that one',
])('compares two configurations of the same phone across turns: %s', (text) => {
  const intent = resolvePhoneIntent([
    user('How much is iPhone 16 128GB?'),
    user(text),
  ]);
  expect(intent?.targets).toEqual(['iphone 16', 'iphone 16']);
  expect(intent?.selectionFor('iphone 16', 0).storage).toEqual([128]);
  expect(intent?.selectionFor('iphone 16', 1).storage).toEqual([256]);
});

it('checks inventory when the shopper asks whether the phone is in stock or not', () => {
  expect(
    resolvePhoneIntent([user('Is iPhone 16 in stock or not?')])
      ?.unsupportedSelection
  ).toBe(false);
  expect(
    resolvePhoneIntent([user('Is iPhone 16 in stock, but not in blue?')])
      ?.unsupportedSelection
  ).toBe(true);
});

it.each([
  'Can an iPhone 16 be used as a webcam?',
  'Compare iPhone 15 Pro and Pro Max',
  'Which is better, iPhone 15 Pro or Pro Max?',
  'How many iPhone 16 units are in stock?',
  'When will iPhone 16 be back in stock?',
  'Was iPhone 16 in stock yesterday?',
  'What’s new in iPhone 16?',
  "What's new with the iPhone 16?",
  'Do you have an iPhone 15 replacement screen?',
  'How much is an iPhone 15 replacement battery?',
  'Do you have an iPhone 15 LCD screen?',
  'iPhone 15 screen assembly',
  'Does iPhone 15 Pro support microSD cards up to 1TB?',
  'Can the iPhone 15 Pro record video files of up to 2GB?',
])('defers an intent that the exact phone path cannot answer: %s', (text) => {
  expect(resolvePhoneIntent([user(text)])).toBeNull();
});

it('does not quote the previous phone when a new price question names an unrelated subject', () => {
  expect(
    resolvePhoneIntent([user('Show me iPhone 15'), user('How much is rent?')])
  ).toBeNull();
  expect(
    resolvePhoneIntent([user('Show me iPhone 15'), user('How much?')])?.targets
  ).toEqual(['iphone 15']);
});
