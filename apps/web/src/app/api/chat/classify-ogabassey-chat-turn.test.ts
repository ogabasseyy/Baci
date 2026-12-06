import { expect, it } from 'vitest';
import { classifyOgabasseyChatTurn } from './classify-ogabassey-chat-turn';

it.each([
  'My phone is an iPhone 13; compare it with iPhone 15',
  'Compare iPhone 15 and Galaxy S24 for file transfer speeds',
  'Can I transfer my photos to an iPhone 15?',
  'Which phone works with Microsoft Exchange?',
  'Would a power bank work with my iPhone 15?',
  'In order to take better photos should I get iPhone 15?',
])('does not isolate a shopper question as commerce or personal data: %s', (content) => {
  expect(classifyOgabasseyChatTurn({ role: 'user', content })).toMatchObject({
    currentPersonal: false,
    currentCommerce: false,
    isolatesShoppingHistory: false,
  });
});

it.each([
  'My phone is 08012345678',
  'My phone number is the one we discussed',
  'My email is customer@example.invalid',
])('still isolates actual contact details: %s', (content) => {
  expect(classifyOgabasseyChatTurn({ role: 'user', content })).toMatchObject({
    currentPersonal: true,
    isolatesShoppingHistory: true,
  });
});

it.each([
  'Where is my order?',
  'Can I pay by bank transfer?',
  'I transferred ₦500,000',
  'Can I exchange my iPhone?',
  'Can I order an iPhone 15?',
  'How do I order?',
  'Can I transfer?',
  'I made a transfer.',
])('retains transaction handling for %s', (content) => {
  expect(classifyOgabasseyChatTurn({ role: 'user', content })).toMatchObject({
    currentCommerce: true,
    isolatesShoppingHistory: true,
  });
});

it('recognizes ranking language without isolating the shopping session', () => {
  expect(
    classifyOgabasseyChatTurn({
      role: 'user',
      content: 'Which is my number one choice?',
    })
  ).toMatchObject({ currentPersonal: false, isolatesShoppingHistory: false });
});

it('guards a current warranty question without discarding earlier shopping context', () => {
  expect(
    classifyOgabasseyChatTurn({
      role: 'user',
      content: 'Does iPhone 16 come with a warranty?',
    })
  ).toMatchObject({
    currentCommerce: true,
    isolatesShoppingHistory: false,
  });
});

it('isolates an assistant reply containing contact details', () => {
  expect(
    classifyOgabasseyChatTurn({
      role: 'assistant',
      content: 'Your contact phone number is 08012345678.',
    })
  ).toMatchObject({
    sensitiveContext: true,
    isolatesShoppingHistory: true,
  });
});

it.each([
  '1,000,000 NGN',
  '1000000 NGN',
])('keeps a budget with a suffix currency in shopping history: %s', (amount) => {
  expect(
    classifyOgabasseyChatTurn({ role: 'user', content: `Under ${amount}` })
      .isolatesShoppingHistory
  ).toBe(false);
});
it('keeps an unmarked local-currency ceiling in shopping history', () => {
  const classified = classifyOgabasseyChatTurn({
    role: 'user',
    content: 'Keep both under 1000000',
  });
  expect(classified.currentPersonal).toBe(false);
  expect(classified.isolatesShoppingHistory).toBe(false);
});
