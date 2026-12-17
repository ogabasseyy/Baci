import { expect, it } from 'vitest';
import { publicShoppingScope } from './public-shopping-scope';

const user = (content: string) => ({ role: 'user' as const, content });
it('requires a public product reference and checks every preceding user turn', () => {
  const product = user('Compare the iPhone 13 and iPhone 12 for photos');
  expect(publicShoppingScope([product])).toBe(true);
  expect(publicShoppingScope([user('My address is private'), product])).toBe(
    false
  );
  expect(
    publicShoppingScope([product, user('What is my wallet balance?')])
  ).toBe(false);
  expect(publicShoppingScope([user('What is the price?')])).toBe(false);
});
