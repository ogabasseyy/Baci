import { expect, it } from 'vitest';
import type { ChatProductResult } from '@/ai/chat-product-result';
import { answerPhoneShopping } from './ogabassey-phone-shopping';

const user = (content: string) => ({ role: 'user' as const, content });
const iphone: ChatProductResult = {
  id: 'iphone',
  slug: 'iphone-16',
  name: 'Apple iPhone 16',
  brand: 'Apple',
  category: 'Phones',
  image_url: null,
  description: null,
  has_variants: false,
  manage_stock: true,
  stock: 5,
  price: 550000,
  status: 'active',
};

it.each([
  false,
  true,
])('keeps available catalog facts when spec research rejects (multiple listings: %s)', async (multiple) => {
  const reply = await answerPhoneShopping({
    messages: [user('How much is the iPhone 16 and how good is the camera?')],
    currency: 'NGN',
    search: async () =>
      multiple
        ? [iphone, { ...iphone, id: 'other', slug: 'iphone-16-used' }]
        : [iphone],
    inspect: async () => ({
      name: iphone.name,
      slug: 'iphone-16',
      price: 550000,
      currency: 'NGN',
      availability: 'in_stock',
      variants: [],
    }),
    research: async () => {
      throw new Error('Research unavailable');
    },
  });
  expect(reply?.text).toContain(
    multiple ? 'several listings' : 'In stock, ₦550,000'
  );
  expect(reply?.text).toContain('couldn’t verify camera specifications');
});
