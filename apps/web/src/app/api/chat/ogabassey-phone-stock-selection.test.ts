import { expect, it } from 'vitest';
import type { ChatProductResult } from '@/ai/chat-product-result';
import type { ChatwootProductCard } from '@/lib/chatwoot/product-card-projection';
import { answerPhoneShopping } from './ogabassey-phone-shopping';

const iphone: ChatProductResult = {
  id: '11',
  slug: 'iphone-11',
  name: 'iPhone 11',
  category: 'Phones',
  brand: 'Apple',
  description: null,
  status: 'active',
  image_url: null,
  price: 200000,
  stock: 0,
  has_variants: true,
  manage_stock: true,
};
const card: ChatwootProductCard = {
  slug: 'iphone-11',
  name: 'iPhone 11',
  currency: 'NGN',
  price: 250000,
  availability: 'in_stock',
  variants: [
    {
      id: 'a',
      attributes: { storage: '64 GB' },
      condition: 'used',
      price: 250000,
      availability: 'in_stock',
    },
    {
      id: 'b',
      attributes: { storage: '128 GB' },
      condition: 'new',
      price: 350000,
      availability: 'in_stock',
    },
    {
      id: 'c',
      attributes: { storage: '256 GB' },
      price: 300000,
      availability: 'out_of_stock',
    },
  ],
};
const user = (content: string) => ({ role: 'user' as const, content });

it.each([
  'yellow 128GB',
  '128GB yellow',
])('answers the stock follow-up for %s and attaches its catalog variant', async (description) => {
  const variantId = 'af198260-f0d7-4f89-ae4b-f5a055759001';
  const reply = await answerPhoneShopping({
    messages: [
      user('How much is an iPhone 11?'),
      user(`Is the ${description} in stock?`),
    ],
    currency: 'NGN',
    search: async () => [iphone],
    inspect: async () => ({
      ...card,
      variants: [
        card.variants[0],
        {
          ...card.variants[1],
          id: variantId,
          attributes: { storage: '128 GB', color: 'Yellow' },
        },
      ],
    }),
  });
  expect(reply?.text).toContain(
    'iPhone 11 (128 GB, yellow) — In stock, ₦350,000.'
  );
  expect(reply?.events[0].products[0]).toMatchObject({
    id: iphone.id,
    selection: { variant_id: variantId },
  });
});
