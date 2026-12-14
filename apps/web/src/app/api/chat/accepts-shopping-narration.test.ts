import { expect, it } from 'vitest';
import { acceptsShoppingNarration as accept } from './accepts-shopping-narration';

const product = {
  id: 'a',
  name: 'iPhone 11',
  slug: 'iphone-11',
  price: 306818.19,
  stock: null,
  hasVariants: true,
  manageStock: false,
  imageUrl: null,
  brand: null,
  description: null,
  category: null,
};
it('keeps naira precision and distinguishes product specs from payments', () => {
  const check = (text: string) =>
    accept(text, [product], new Set([product.price]));
  for (const text of ['The iPhone 11 starts at ₦306,818.19.', '₦306818.19'])
    expect(check(text)).toBe(true);
  for (const text of [
    'This has a 4000 mAh battery.',
    'It costs three hundred thousand naira.',
    'The iPhone 11 comes in purple.',
    'A brand new iPhone 11.',
    'The 256GB model is ₦306,818.19.',
    '₦306,818.18',
    '₦306,818.20',
    '£306,818.19',
    'Transfer the money',
    'https://example.com',
    'Give me your OTP',
  ])
    expect(check(text)).toBe(false);
  expect(accept('Available in stock.', [], new Set())).toBe(false);
});
