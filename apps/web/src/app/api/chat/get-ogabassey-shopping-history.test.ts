import { expect, it } from 'vitest';
import { getOgabasseyShoppingHistory } from './get-ogabassey-shopping-history';

it('keeps a new product conversation after a checkout discussion', () => {
  const shopping = [
    { role: 'user' as const, content: 'iPhone 11' },
    { role: 'user' as const, content: 'How much is that one?' },
  ];
  expect(
    getOgabasseyShoppingHistory([
      { role: 'user', content: 'Where is my order?' },
      { role: 'assistant', content: 'Look up the order in your account.' },
      ...shopping,
    ])
  ).toEqual(shopping);
});

it('retains device comparisons and technical discussion through a price follow-up', () => {
  const shopping = [
    {
      role: 'user' as const,
      content: 'My phone is an iPhone 13. Compare it with iPhone 15.',
    },
    {
      role: 'assistant' as const,
      content: 'Are file transfer speeds a priority for you?',
    },
    { role: 'user' as const, content: 'How much is the second one?' },
  ];
  expect(getOgabasseyShoppingHistory(shopping)).toEqual(shopping);
});

it('retains a comparison after a question about a phone’s tracking features', () => {
  const shopping = [
    { role: 'user' as const, content: 'Compare iPhone 13 and iPhone 15.' },
    {
      role: 'assistant' as const,
      content: 'Is sleep tracking important to you?',
    },
    { role: 'user' as const, content: 'How much is the second one?' },
  ];
  expect(getOgabasseyShoppingHistory(shopping)).toEqual(shopping);
});

it('retains the chosen phone after a wallet capability question', () => {
  const shopping = [
    { role: 'user' as const, content: 'I’m looking for a used iPhone 15.' },
    { role: 'user' as const, content: 'Does it support Apple Pay?' },
    { role: 'assistant' as const, content: 'This iPhone supports Apple Pay.' },
    { role: 'user' as const, content: 'How much is it?' },
  ];
  expect(getOgabasseyShoppingHistory(shopping)).toEqual(shopping);
});

it('removes both a contact prompt and the answer before resuming shopping', () => {
  const fresh = { role: 'user' as const, content: 'Show me an iPhone 11' };
  expect(
    getOgabasseyShoppingHistory([
      { role: 'assistant', content: 'Please enter your full name.' },
      { role: 'user', content: 'Ada Example' },
      fresh,
    ])
  ).toEqual([fresh]);
});

it('excludes all answers to a contact prompt even when the customer corrected a name', () => {
  const fresh = { role: 'user' as const, content: 'Show me an iPhone 11' };
  expect(
    getOgabasseyShoppingHistory([
      { role: 'assistant', content: 'Please enter your full name.' },
      { role: 'user', content: 'Ada' },
      { role: 'user', content: 'Ada Example' },
      fresh,
    ])
  ).toEqual([fresh]);
});
