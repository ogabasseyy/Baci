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
