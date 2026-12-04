import { expect, it } from 'vitest';
import { classifyOgabasseyChatTurn } from './classify-ogabassey-chat-turn';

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
